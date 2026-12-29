import {
  cliCommand,
  defineCli,
  PluginCliError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import {
  tokenUsageHostContract,
  tokenUsageRpcContract,
  periodSchema,
  USAGE_TAG,
  type Period,
  type Usage,
} from "./contract.js";
import {
  formatCost,
  formatShare,
  formatTokens,
  TOKEN_TYPES,
} from "./format.js";
import type { KnownProject } from "./projects.js";
import {
  createStore,
  MIGRATIONS,
  type ThreadSnapshot,
  type TokenCounts,
} from "./store.js";

const DAY_MS = 24 * 60 * 60_000;
const STALE_AFTER_MS = 60_000;
const READ_TIMEOUT_MS = 2 * 60_000;
const THREAD_PAGE_SIZE = 500;
const IDENTITY_BATCH = 10;

const ACP_PROVIDER_PREFIX = "acp-";

const PERIOD_OPTIONS = {
  days: {
    type: "integer",
    min: 1,
    max: 3650,
    description:
      "Days to cover, today included (default: everything collected)",
  },
  from: {
    type: "string",
    description: "First day to cover, as YYYY-MM-DD",
  },
  to: {
    type: "string",
    description: "Last day to cover, as YYYY-MM-DD",
  },
} as const;
const JSON_OPTION = {
  type: "boolean",
  description: "Emit machine-readable JSON",
} as const;

const BREAKDOWNS = [
  "provider",
  "project",
  "thread",
  "model",
  "agent",
  "type",
  "day",
] as const;
type BreakdownName = (typeof BREAKDOWNS)[number];

function periodFromOptions({
  days,
  from,
  to,
}: {
  days?: number;
  from?: string;
  to?: string;
}): Period {
  if (from === undefined && to === undefined) return { days: days ?? null };
  if (days !== undefined)
    throw new PluginCliError("Pass --days or a date range", {
      code: "period_conflict",
      hint: "Drop --days, or drop --from and --to.",
    });
  const period = periodSchema.safeParse({ from: from ?? null, to: to ?? null });
  if (!period.success)
    throw new PluginCliError("--from and --to take a date", {
      code: "invalid_date",
      hint: "Write it as YYYY-MM-DD, such as 2026-12-01.",
    });
  if (from !== undefined && to !== undefined && from > to)
    throw new PluginCliError("--from is after --to", {
      code: "invalid_range",
      hint: "Swap the two dates.",
    });
  return period.data;
}

interface ReportedUsage {
  inputTokens: number;
  cachedInputTokens: number;
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens: number;
}

interface Row {
  label: string;
  cost: number;
  tokens: number | null;
}

function breakdownRows(report: Usage, by: BreakdownName): Row[] {
  if (by === "provider")
    return report.providers.map((row) => ({
      ...row,
      label: `${row.name}  ${row.id}`,
    }));
  if (by === "project")
    return report.projects.map((row) => ({
      ...row,
      label: `${row.name}  ${row.id}`,
    }));
  if (by === "thread")
    return report.threads.map((row) => ({
      ...row,
      label: `${row.id}  ${row.title} (${row.projectName})`,
    }));
  if (by === "model")
    return report.models.map((row) => ({
      ...row,
      label: row.priced ? row.model : `${row.model} (no known price)`,
    }));
  if (by === "agent")
    return report.agentTypes.map((row) => ({
      ...row,
      label: row.agents === 0 ? row.type : `${row.type} x${row.agents}`,
    }));
  if (by === "type")
    return TOKEN_TYPES.map(({ key, label }) => ({
      label,
      cost: report.costs[key],
      tokens: report.tokens[key],
    }));
  const costs = new Map<string, number>();
  for (const { day, cost } of report.days)
    costs.set(day, (costs.get(day) ?? 0) + cost);
  return [...costs].map(([label, cost]) => ({ label, cost, tokens: null }));
}

function renderRows(rows: readonly Row[], total: number): string {
  return rows
    .map(({ label, cost, tokens }) =>
      [
        formatCost(cost).padStart(9),
        formatShare(cost, total).padStart(5),
        ...(tokens === null ? [] : [formatTokens(tokens).padStart(8)]),
        ` ${label}`,
      ].join(" "),
    )
    .join("\n");
}

function tokenCounts(usage: ReportedUsage): TokenCounts {
  return {
    input: usage.inputTokens,
    cacheRead: usage.cacheReadInputTokens ?? usage.cachedInputTokens,
    cacheWrite: usage.cacheWriteInputTokens ?? 0,
    output: usage.outputTokens,
  };
}

export default async function tokenUsagePlugin(bb: BbPluginApi): Promise<void> {
  const db = bb.storage.database();
  bb.storage.migrate(db, MIGRATIONS);
  const store = createStore(db);
  const host = bb.hosts.experimental_client({
    contract: tokenUsageHostContract,
  });

  async function readHost(hostId: string): Promise<number> {
    let added = 0;
    for (;;) {
      const { chunks, more } = await host.call(
        "read",
        { cursors: store.cursors(hostId) },
        { hostId, timeoutMs: READ_TIMEOUT_MS },
      );
      added += store.ingest(hostId, chunks);
      if (!more) return added;
    }
  }

  async function allThreads(): Promise<ThreadSnapshot[]> {
    const threads: ThreadSnapshot[] = [];
    for (let offset = 0; ; offset += THREAD_PAGE_SIZE) {
      const page = await bb.sdk.threads.list({
        includeHidden: true,
        limit: THREAD_PAGE_SIZE,
        offset,
      });
      threads.push(
        ...page.map(
          ({ id, title, titleFallback, projectId, providerId, updatedAt }) => ({
            id,
            title: title ?? titleFallback ?? "Untitled thread",
            projectId,
            providerId,
            updatedAt,
          }),
        ),
      );
      if (page.length < THREAD_PAGE_SIZE) return threads;
    }
  }

  async function providerSessionIds(threadId: string): Promise<string[]> {
    const events = await bb.sdk.threads.events.list({
      threadId,
      types: ["thread/identity"],
    });
    return events.flatMap((event) =>
      event.type === "thread/identity" ? [event.data.providerThreadId] : [],
    );
  }

  async function modelBefore(threadId: string, seq: number): Promise<string> {
    const [turn] = await bb.sdk.threads.events.list({
      threadId,
      types: ["client/turn/requested"],
      beforeSeq: seq,
      order: "desc",
      limit: 1,
    });
    return turn?.type === "client/turn/requested"
      ? turn.data.execution.model
      : "unknown";
  }

  async function saveReportedUsage(
    { id: threadId, providerId }: ThreadSnapshot,
    sessionIds: readonly string[],
  ): Promise<number> {
    const events = await bb.sdk.threads.events.list({
      threadId,
      types: ["thread/tokenUsage/updated"],
      afterSeq: Math.max(0, ...sessionIds.map(store.lastSeq)),
      order: "asc",
    });
    let added = 0;
    for (const event of events) {
      if (event.type !== "thread/tokenUsage/updated") continue;
      const { providerThreadId, tokenUsage } = event.data;
      added += store.saveRunningTotal({
        sessionId: providerThreadId,
        provider: providerId,
        seq: event.seq,
        ts: event.createdAt,
        model: await modelBefore(threadId, event.seq),
        total: tokenCounts(tokenUsage.total),
        last: tokenCounts(tokenUsage.last),
      });
    }
    return added;
  }

  async function syncThread(thread: ThreadSnapshot): Promise<number> {
    const sessionIds = await providerSessionIds(thread.id);
    const added = thread.providerId.startsWith(ACP_PROVIDER_PREFIX)
      ? await saveReportedUsage(thread, sessionIds)
      : 0;
    store.saveThread(thread, sessionIds);
    return added;
  }

  async function syncThreads(): Promise<number> {
    const changed = store.changedThreads(await allThreads());
    let added = 0;
    for (let start = 0; start < changed.length; start += IDENTITY_BATCH) {
      const counts = await Promise.all(
        changed.slice(start, start + IDENTITY_BATCH).map(syncThread),
      );
      for (const count of counts) added += count;
    }
    return added;
  }

  async function knownProjects(): Promise<KnownProject[]> {
    const projects = await bb.sdk.projects.list({ includePersonal: true });
    return projects.map(({ id, name, kind, sources }) => ({
      id,
      name,
      personal: kind === "personal",
      paths: sources.map((source) => source.path),
    }));
  }

  async function collectOnce(): Promise<number> {
    let added = await syncThreads();
    const hosts = (await bb.sdk.hosts.list()).filter(
      ({ status }) => status === "connected",
    );
    const results = await Promise.allSettled(
      hosts.map(({ id }) => readHost(id)),
    );
    store.saveProviders(
      (await bb.sdk.providers.list()).map(({ id, displayName }) => ({
        id,
        name: displayName,
      })),
    );
    store.refresh(await knownProjects());
    results.forEach((result, index) => {
      if (result.status === "fulfilled") added += result.value;
      else
        bb.log.warn(
          `could not read session logs on ${hosts[index]!.name}: ${String(result.reason)}`,
        );
    });
    return added;
  }

  let collecting: Promise<number> | null = null;
  let collectedAt = 0;
  function collect(): Promise<number> {
    collecting ??= collectOnce().finally(() => {
      collecting = null;
      collectedAt = Date.now();
      bb.rpc.experimental_invalidate([USAGE_TAG]);
    });
    return collecting;
  }

  function collectIfStale(): void {
    if (Date.now() - collectedAt < STALE_AFTER_MS) return;
    collect().catch((error: unknown) =>
      bb.log.warn(`token usage collection failed: ${String(error)}`),
    );
  }

  bb.background.schedule("collect", "*/5 * * * *", async () => {
    await collect();
  });

  bb.rpc.register(tokenUsageRpcContract, {
    "usage.report"(scope) {
      collectIfStale();
      return {
        ...store.report(scope, Date.now()),
        collecting: collecting !== null,
      };
    },
    "usage.thread": ({ id, period }) => store.thread(id, period, Date.now()),
  });

  bb.cli.register(
    defineCli({
      name: "token-usage",
      summary:
        "See where Claude Code, Codex, Antigravity and other agents' tokens went, with the cost at API prices",
      commands: {
        report: cliCommand({
          summary:
            "Cost and tokens by provider, project, thread, model, agent, token type or day",
          options: {
            ...PERIOD_OPTIONS,
            by: {
              type: "enum",
              values: BREAKDOWNS,
              default: "project",
              description: "What to group by (default project)",
            },
            project: {
              type: "string",
              description: "Only this project id, from --by project",
            },
            provider: {
              type: "string",
              description: "Only this provider id, from --by provider",
            },
            limit: {
              type: "integer",
              min: 1,
              max: 200,
              default: 20,
              description: "Rows to print (default 20)",
            },
            json: {
              type: "boolean",
              description: "Emit every breakdown as JSON",
            },
          },
          async run({ options }) {
            const period = periodFromOptions(options);
            await collect();
            const report = store.report(
              {
                period,
                projectId: options.project ?? null,
                provider: options.provider ?? null,
              },
              Date.now(),
            );
            if (options.json)
              return { exitCode: 0, stdout: JSON.stringify(report) };
            const { total, from, to } = report;
            const rows = breakdownRows(report, options.by as BreakdownName);
            const shown =
              options.by === "day"
                ? rows.slice(-options.limit)
                : rows.slice(0, options.limit);
            const heading = `${from} to ${to}: ${formatCost(total.cost)} at API prices, ${formatTokens(total.tokens)} tokens, ${total.responses} responses`;
            return {
              exitCode: 0,
              stdout: `${heading}\n${renderRows(shown, total.cost)}`,
            };
          },
        }),
        thread: cliCommand({
          summary: "Break one thread down by token type, model and subagent",
          positionals: [
            {
              name: "id",
              description:
                "Thread id, or session id for a session outside bb (default: the current thread)",
            },
          ],
          options: { ...PERIOD_OPTIONS, json: JSON_OPTION },
          async run({ positionals, options }, context) {
            const id = positionals.id ?? context.threadId;
            if (id === undefined)
              throw new PluginCliError("No thread to report on", {
                code: "thread_required",
                hint: "Pass a thread id.",
              });
            const period = periodFromOptions(options);
            await collect();
            const detail = store.thread(id, period, Date.now());
            if (options.json)
              return { exitCode: 0, stdout: JSON.stringify(detail) };
            if (detail.models.length === 0)
              return { exitCode: 0, stdout: `No usage recorded for ${id}` };
            const total = detail.models.reduce((sum, row) => sum + row.cost, 0);
            const sections = [
              TOKEN_TYPES.map(({ key, label }) => ({
                label,
                cost: detail.costs[key],
                tokens: null,
              })),
              detail.models.map((row) => ({ ...row, label: row.model })),
              detail.agents.map((row) => ({
                ...row,
                label: `${row.type}: ${row.description ?? row.id}`,
              })),
            ];
            return {
              exitCode: 0,
              stdout: [
                `${id}: ${formatCost(total)} at API prices`,
                ...sections
                  .filter((rows) => rows.length > 0)
                  .map((rows) => renderRows(rows, total)),
              ].join("\n\n"),
            };
          },
        }),
        collect: cliCommand({
          summary: "Read new session log lines on every connected machine now",
          options: { json: JSON_OPTION },
          async run({ options }) {
            const responses = await collect();
            return {
              exitCode: 0,
              stdout: options.json
                ? JSON.stringify({ responses })
                : `Stored ${responses} new model responses`,
            };
          },
        }),
      },
    }),
  );
}
