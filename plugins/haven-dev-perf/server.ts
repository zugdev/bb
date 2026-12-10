import { cliCommand, defineCli, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { havenDevPerfHostContract, type Chunk, type Cursor } from "./contract.js";
import { parseLine } from "./parse.js";
import {
  findBreaches,
  firstSeenLines,
  fmt,
  metricName,
  renderReport,
  summarize,
  type Breach,
  type FirstSeen,
  type MetricStats,
  type Sample,
  type SampleKind,
} from "./report.js";

const HAVEN_PROJECT_ID = "proj_b7unixj6ir";
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const LAST_THREAD_DATE_KEY = "last-thread-date";
const READ_TIMEOUT_MS = 2 * 60_000;

const KIND_FILTERS = {
  all: ["boot", "graph", "cold_start", "request", "action"],
  startup: ["boot", "graph", "cold_start"],
  request: ["request"],
  action: ["action"],
} as const satisfies Record<string, readonly SampleKind[]>;

const JSON_OPTION = { type: "boolean", description: "Emit machine-readable JSON" } as const;

interface CursorRow {
  path: string;
  ino: number;
  birth_ms: number;
  offset: number;
  pending_boot_ms: number | null;
}

function localDate(ms: number): string {
  return new Date(ms).toLocaleDateString("sv-SE");
}

export default async function havenDevPerfPlugin(bb: BbPluginApi): Promise<void> {
  const db = bb.storage.database();
  bb.storage.migrate(db, [
    `CREATE TABLE samples (id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, worktree TEXT NOT NULL, branch TEXT NOT NULL, head TEXT NOT NULL, kind TEXT NOT NULL, metric TEXT NOT NULL, status INTEGER, ms REAL)`,
    `CREATE INDEX samples_ts ON samples (ts)`,
    `CREATE INDEX samples_metric_ts ON samples (metric, ts)`,
    `CREATE TABLE cursors (path TEXT PRIMARY KEY, ino INTEGER NOT NULL, birth_ms REAL NOT NULL, offset INTEGER NOT NULL, pending_boot_ms REAL)`,
  ]);
  const host = bb.hosts.experimental_client({ contract: havenDevPerfHostContract });

  const selectCursors = db.prepare<[], CursorRow>(`SELECT * FROM cursors`);
  const upsertCursor = db.prepare(
    `INSERT INTO cursors (path, ino, birth_ms, offset, pending_boot_ms) VALUES (@path, @ino, @birthMs, @offset, @pendingBootMs)
     ON CONFLICT (path) DO UPDATE SET ino = excluded.ino, birth_ms = excluded.birth_ms, offset = excluded.offset, pending_boot_ms = excluded.pending_boot_ms`,
  );
  const insertSample = db.prepare(
    `INSERT INTO samples (ts, worktree, branch, head, kind, metric, status, ms) VALUES (@ts, @worktree, @branch, @head, @kind, @metric, @status, @ms)`,
  );
  const selectSamples = db.prepare<[number, number], Sample>(
    `SELECT kind, metric, ms FROM samples WHERE ts >= ? AND ts < ? AND kind != 'hmr'`,
  );
  const countHmr = db.prepare<[number, number], { n: number }>(
    `SELECT COUNT(*) AS n FROM samples WHERE ts >= ? AND ts < ? AND kind = 'hmr'`,
  );
  const selectFirstSeen = db.prepare<[string, number, number, number], FirstSeen>(
    `SELECT branch, head, worktree, MIN(ts) AS firstAt, COUNT(*) AS count, MAX(ms) AS worstMs
     FROM samples WHERE metric = ? AND ts >= ? AND ts < ? AND ms > ?
     GROUP BY branch, head, worktree ORDER BY firstAt LIMIT 3`,
  );

  const ingest = db.transaction((chunks: readonly Chunk[]) => {
    let samples = 0;
    const cursors = new Map(selectCursors.all().map((row) => [row.path, row]));
    for (const chunk of chunks) {
      const previous = cursors.get(chunk.path);
      const sameFile = previous?.ino === chunk.ino && previous.birth_ms === chunk.birthMs;
      let pendingBootMs = sameFile ? previous.pending_boot_ms : null;
      const base = { ts: Math.round(chunk.mtimeMs), worktree: chunk.worktree, branch: chunk.branch, head: chunk.head };
      const add = (kind: SampleKind | "hmr", method: string | null, route: string | null, status: number | null, ms: number | null) => {
        const metric = kind === "hmr" ? "hmr update" : metricName(kind, method, route);
        insertSample.run({ ...base, kind, metric, status, ms });
        samples += 1;
      };
      for (const line of chunk.text.split("\n")) {
        const event = parseLine(line);
        if (event === null) continue;
        if (event.kind === "boot") {
          add("boot", null, null, null, event.ms);
          pendingBootMs = event.ms;
        } else if (event.kind === "graph") {
          add("graph", null, null, null, event.ms);
          if (pendingBootMs !== null) add("cold_start", null, null, null, pendingBootMs + event.ms);
          pendingBootMs = null;
        } else if (event.kind === "request") add("request", event.method, event.route, event.status, event.ms);
        else if (event.kind === "action") add("action", null, event.route, null, event.ms);
        else add("hmr", null, null, null, null);
      }
      upsertCursor.run({ path: chunk.path, ino: chunk.ino, birthMs: chunk.birthMs, offset: chunk.nextOffset, pendingBootMs });
    }
    return samples;
  });

  async function primaryHostId(): Promise<string> {
    const { primaryHostId } = await bb.sdk.system.config();
    if (primaryHostId === null) throw new Error("This bb server has no host daemon of its own");
    return primaryHostId;
  }

  async function collectOnce(): Promise<{ files: number; samples: number }> {
    const hostId = await primaryHostId();
    let files = 0;
    let samples = 0;
    for (;;) {
      const cursors: Cursor[] = selectCursors
        .all()
        .map((row) => ({ path: row.path, ino: row.ino, birthMs: row.birth_ms, offset: row.offset }));
      const result = await host.call("read", { cursors }, { hostId, timeoutMs: READ_TIMEOUT_MS });
      files += result.chunks.length;
      samples += ingest(result.chunks);
      if (!result.more || result.chunks.length === 0) return { files, samples };
    }
  }

  let collecting: Promise<{ files: number; samples: number }> | null = null;
  function collect(): Promise<{ files: number; samples: number }> {
    collecting ??= collectOnce().finally(() => {
      collecting = null;
    });
    return collecting;
  }

  function stats(from: number, to: number, kinds: readonly SampleKind[] = KIND_FILTERS.all): MetricStats[] {
    return summarize(selectSamples.all(from, to).filter((sample) => kinds.includes(sample.kind)));
  }

  async function spawnInvestigation(
    date: string,
    reportPath: string,
    breaches: readonly { breach: Breach; firstSeen: readonly FirstSeen[] }[],
  ): Promise<string> {
    const findings = breaches.flatMap(({ breach, firstSeen }, index) => {
      const base = breach.baseline;
      const numbers = `last 24h n=${breach.current.count} p50 ${fmt(breach.current.p50)} p95 ${fmt(breach.current.p95)} max ${fmt(breach.current.max)}`;
      const baseline = base === null ? "no baseline" : `7 day baseline n=${base.count} p50 ${fmt(base.p50)} p95 ${fmt(base.p95)}`;
      return [`${index + 1}. \`${breach.metric}\`: ${breach.reason}. ${numbers}; ${baseline}.`, ...firstSeenLines(firstSeen)];
    });
    const prompt = [
      `The local dev loop of the app got slower on ${date}. Investigate these breaches and find the cause:`,
      "",
      ...findings,
      "",
      `Timings come from the \`.devlogs/devserver*.log\` files that \`haven app dev\` writes. The full report is ${reportPath}.`,
      "Compare the commits above with their merge base on `development`, reproduce with `haven app dev`, and report the cause and a proposed fix before changing anything.",
      "Nothing you commit, push or post may mention bb, agents, AI tooling or this report.",
    ].join("\n");
    const thread = await bb.sdk.threads.spawn({
      projectId: HAVEN_PROJECT_ID,
      environment: { type: "project-default" },
      title: `Dev perf regression: ${breaches[0]!.breach.metric}`,
      prompt,
    });
    await bb.storage.kv.set(LAST_THREAD_DATE_KEY, date);
    return thread.id;
  }

  async function report(skipThread: boolean) {
    await collect();
    const now = Date.now();
    const date = localDate(now);
    const current = stats(now - DAY_MS, now);
    const baseline = stats(now - 8 * DAY_MS, now - DAY_MS);
    const breaches = findBreaches(current, baseline).map((breach) => ({
      breach,
      firstSeen: selectFirstSeen.all(breach.metric, now - DAY_MS, now, breach.limitMs),
    }));
    const markdown = renderReport({ date, current, baseline, breaches, hmrUpdates: countHmr.get(now - DAY_MS, now)?.n ?? 0 });
    const { path } = await host.call("writeReport", { name: `${date}.md`, markdown }, { hostId: await primaryHostId() });
    const alreadySpawned = (await bb.storage.kv.get<string>(LAST_THREAD_DATE_KEY)) === date;
    const threadId =
      breaches.length > 0 && !skipThread && !alreadySpawned ? await spawnInvestigation(date, path, breaches) : null;
    return { date, path, breaches: breaches.map(({ breach }) => `${breach.metric}: ${breach.reason}`), threadId };
  }

  bb.background.schedule("collect", "*/5 * * * *", async () => {
    await collect();
  });

  bb.events.on("thread.archived", async ({ thread }) => {
    if (thread.projectId === HAVEN_PROJECT_ID) await collect();
  });

  bb.cli.register(
    defineCli({
      name: "haven-dev-perf",
      summary: "Query haven dev server timings collected from .devlogs",
      commands: {
        collect: cliCommand({
          summary: "Ingest new lines from every haven worktree's .devlogs/*.log now",
          options: { json: JSON_OPTION },
          async run(input) {
            const result = await collect();
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(result)
                : `Read ${result.files} log files, stored ${result.samples} samples`,
            };
          },
        }),
        top: cliCommand({
          summary: "Slowest metrics by p95 over a window",
          options: {
            since: {
              type: "duration",
              defaultUnit: "h",
              default: 7 * DAY_MS,
              min: 60_000,
              description: "Window ending now, such as 24h or 30d (default 7d)",
            },
            kind: {
              type: "enum",
              values: Object.keys(KIND_FILTERS),
              default: "all",
              description: "startup (boot, graph evaluation, both summed), request, action, or all",
            },
            limit: { type: "integer", min: 1, max: 500, default: 20, description: "Rows to print (default 20)" },
            json: JSON_OPTION,
          },
          async run(input) {
            const now = Date.now();
            const kinds = KIND_FILTERS[input.options.kind as keyof typeof KIND_FILTERS];
            if (kinds === undefined) throw new PluginCliError(`unknown kind ${input.options.kind}`);
            const rows = stats(now - input.options.since, now, kinds)
              .sort((a, b) => b.p95 - a.p95)
              .slice(0, input.options.limit);
            if (input.options.json) return { exitCode: 0, stdout: JSON.stringify(rows) };
            if (rows.length === 0) return { exitCode: 0, stdout: "No samples in this window" };
            const width = Math.max(...rows.map((row) => row.metric.length));
            const lines = rows.map(
              (row) =>
                `${row.metric.padEnd(width)}  n=${String(row.count).padEnd(5)} p50 ${fmt(row.p50).padEnd(8)} p95 ${fmt(row.p95).padEnd(8)} max ${fmt(row.max)}`,
            );
            return { exitCode: 0, stdout: lines.join("\n") };
          },
        }),
        report: cliCommand({
          summary: "Compare the last 24h with the trailing 7 days, write the daily report and open an investigation thread on a breach",
          options: {
            "skip-thread": { type: "boolean", description: "Write the report without starting a thread in the haven project" },
            quiet: { type: "boolean", description: "Print only when a thread was started, for the daily automation" },
            json: JSON_OPTION,
          },
          async run(input) {
            const result = await report(input.options["skip-thread"]);
            if (input.options.json) return { exitCode: 0, stdout: JSON.stringify(result) };
            if (input.options.quiet && result.threadId === null) return { exitCode: 0, stdout: "" };
            const lines = [`Report: ${result.path}`, ...result.breaches.map((breach) => `Breach: ${breach}`)];
            if (result.threadId !== null) lines.push(`Started investigation thread ${result.threadId}`);
            return { exitCode: 0, stdout: lines.join("\n") };
          },
        }),
      },
    }),
  );
}
