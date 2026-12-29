import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type {
  Amounts,
  Cursor,
  LogChunk,
  ModelResponse,
  Period,
  ProjectSpend,
  ThreadDetail,
  Usage,
  UsageReport,
} from "./contract.js";
import { PRICE_TIERS, type PriceTier } from "./prices.js";
import { projectOfFolder, type KnownProject } from "./projects.js";

type Database = ReturnType<BbPluginApi["storage"]["database"]>;

const DAY_MS = 24 * 60 * 60_000;
const COLOR_SLOTS = 7;
const MAX_THREADS = 200;
const MAX_THREAD_AGENTS = 50;

export const MIGRATIONS = [
  `CREATE TABLE responses (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, agent_id TEXT, model TEXT NOT NULL, ts INTEGER NOT NULL, input INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write_5m INTEGER NOT NULL, cache_write_1h INTEGER NOT NULL, output INTEGER NOT NULL)`,
  `CREATE INDEX responses_ts ON responses (ts)`,
  `CREATE INDEX responses_session ON responses (session_id)`,
  `CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, thread_id TEXT, project_id TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX sessions_thread ON sessions (thread_id)`,
  `CREATE TABLE thread_sessions (session_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL)`,
  `CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, outside INTEGER NOT NULL)`,
  `CREATE TABLE agents (id TEXT PRIMARY KEY, type TEXT NOT NULL, description TEXT)`,
  `CREATE TABLE cursors (host_id TEXT NOT NULL, path TEXT NOT NULL, ino INTEGER NOT NULL, birth_ms REAL NOT NULL, offset INTEGER NOT NULL, model TEXT, PRIMARY KEY (host_id, path))`,
  `CREATE TABLE prices (model TEXT NOT NULL, min_prompt INTEGER NOT NULL, max_prompt INTEGER NOT NULL, input REAL NOT NULL, output REAL NOT NULL, cache_read REAL NOT NULL, cache_write_5m REAL NOT NULL, cache_write_1h REAL NOT NULL, PRIMARY KEY (model, min_prompt))`,
  `CREATE TABLE session_titles (session_id TEXT PRIMARY KEY, title TEXT NOT NULL)`,
  `CREATE VIEW priced_responses AS
   SELECT r.ts, date(r.ts / 1000, 'unixepoch', 'localtime') AS day, r.session_id, r.agent_id, r.model,
     r.input, r.cache_read, r.cache_write_5m, r.cache_write_1h, r.output,
     p.model IS NOT NULL AS priced,
     COALESCE(r.input * p.input / 1e6, 0) AS cost_input,
     COALESCE(r.cache_read * p.cache_read / 1e6, 0) AS cost_cache_read,
     COALESCE(r.cache_write_5m * p.cache_write_5m / 1e6, 0) AS cost_cache_write_5m,
     COALESCE(r.cache_write_1h * p.cache_write_1h / 1e6, 0) AS cost_cache_write_1h,
     COALESCE(r.output * p.output / 1e6, 0) AS cost_output
   FROM responses r
   LEFT JOIN prices p ON p.model = r.model AND r.input + r.cache_read + r.cache_write_5m + r.cache_write_1h BETWEEN p.min_prompt AND p.max_prompt`,
  `CREATE TABLE daily (day TEXT NOT NULL, session_id TEXT NOT NULL, agent_id TEXT, model TEXT NOT NULL, responses INTEGER NOT NULL, last_at INTEGER NOT NULL, priced INTEGER NOT NULL, input INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write_5m INTEGER NOT NULL, cache_write_1h INTEGER NOT NULL, output INTEGER NOT NULL, cost_input REAL NOT NULL, cost_cache_read REAL NOT NULL, cost_cache_write_5m REAL NOT NULL, cost_cache_write_1h REAL NOT NULL, cost_output REAL NOT NULL)`,
  `CREATE INDEX daily_day ON daily (day)`,
  `CREATE VIEW usage AS
   SELECT d.*, COALESCE(s.thread_id, s.id) AS thread_key, s.project_id,
     d.input + d.cache_read + d.cache_write_5m + d.cache_write_1h + d.output AS tokens,
     d.cost_input + d.cost_cache_read + d.cost_cache_write_5m + d.cost_cache_write_1h + d.cost_output AS cost
   FROM daily d JOIN sessions s ON s.id = d.session_id`,
  `ALTER TABLE sessions ADD COLUMN provider TEXT NOT NULL DEFAULT 'codex'`,
  `UPDATE sessions SET provider = 'claude-code' WHERE id IN (SELECT session_id FROM responses WHERE model LIKE 'claude%')`,
  `DROP VIEW usage`,
  `CREATE VIEW usage AS
   SELECT d.*, COALESCE(s.thread_id, s.id) AS thread_key, s.project_id, s.provider,
     d.input + d.cache_read + d.cache_write_5m + d.cache_write_1h + d.output AS tokens,
     d.cost_input + d.cost_cache_read + d.cost_cache_write_5m + d.cost_cache_write_1h + d.cost_output AS cost
   FROM daily d JOIN sessions s ON s.id = d.session_id`,
  `CREATE TABLE providers (id TEXT PRIMARY KEY, name TEXT NOT NULL)`,
  `CREATE TABLE running_totals (session_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, input INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL, output INTEGER NOT NULL)`,
  `DELETE FROM threads WHERE id NOT IN (SELECT thread_id FROM sessions WHERE thread_id IS NOT NULL)`,
];

const SPEND = `SUM(cost) AS cost, SUM(tokens) AS tokens, SUM(responses) AS responses`;
const TOKEN_AMOUNTS = `TOTAL(input) AS input, TOTAL(cache_read) AS cacheRead, TOTAL(cache_write_5m) AS cacheWrite5m, TOTAL(cache_write_1h) AS cacheWrite1h, TOTAL(output) AS output`;
const COST_AMOUNTS = `TOTAL(cost_input) AS input, TOTAL(cost_cache_read) AS cacheRead, TOTAL(cost_cache_write_5m) AS cacheWrite5m, TOTAL(cost_cache_write_1h) AS cacheWrite1h, TOTAL(cost_output) AS output`;
const IN_PERIOD = `day BETWEEN @from AND @to`;
const OF_PROJECT = `(@projectId IS NULL OR project_id = @projectId)`;
const OF_PROVIDER = `(@provider IS NULL OR provider = @provider)`;
const IN_SCOPE = `${IN_PERIOD} AND ${OF_PROJECT} AND ${OF_PROVIDER}`;
const IN_THREAD = `thread_key = @id AND ${IN_PERIOD}`;

export interface ThreadSnapshot {
  id: string;
  title: string;
  projectId: string;
  providerId: string;
  updatedAt: number;
}

export interface KnownProvider {
  id: string;
  name: string;
}

export interface TokenCounts {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface RunningTotal {
  sessionId: string;
  provider: string;
  seq: number;
  ts: number;
  model: string;
  total: TokenCounts;
  last: TokenCounts;
}

interface Scope {
  period: Period;
  projectId: string | null;
  provider: string | null;
}

const COUNTS = ["input", "cacheRead", "cacheWrite", "output"] as const;

function tokensSince(
  previous: TokenCounts | undefined,
  { total, last }: RunningTotal,
): TokenCounts {
  const restarted =
    previous === undefined ||
    COUNTS.every((key) => total[key] === last[key]) ||
    COUNTS.some((key) => total[key] < previous[key]);
  if (restarted) return total;
  return {
    input: total.input - previous.input,
    cacheRead: total.cacheRead - previous.cacheRead,
    cacheWrite: total.cacheWrite - previous.cacheWrite,
    output: total.output - previous.output,
  };
}

function localDay(ms: number): string {
  return new Date(ms).toLocaleDateString("sv-SE");
}

function firstDayOfPeriod(lastDay: string, days: number): string {
  const day = new Date(`${lastDay}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - days + 1);
  return day.toISOString().slice(0, 10);
}

function daysInRange(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
}

function shortenHome(cwd: string): string {
  return cwd.replace(
    /^(?:\/(?:Users|home)\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/u,
    "~",
  );
}

export function createStore(db: Database) {
  const insertPrice = db.prepare<[PriceTier]>(
    `INSERT INTO prices VALUES (@model, @minPrompt, @maxPrompt, @input, @output, @cacheRead, @cacheWrite5m, @cacheWrite1h)`,
  );
  db.transaction(() => {
    db.prepare(`DELETE FROM prices`).run();
    for (const tier of PRICE_TIERS) insertPrice.run(tier);
  })();

  const insertResponse = db.prepare(
    `INSERT OR IGNORE INTO responses VALUES (@id, @sessionId, @agentId, @model, @ts, @input, @cacheRead, @cacheWrite5m, @cacheWrite1h, @output)`,
  );
  const insertSession = db.prepare(
    `INSERT OR IGNORE INTO sessions (id, cwd, provider) VALUES (@id, @cwd, @provider)`,
  );
  const insertAgent = db.prepare(
    `INSERT OR IGNORE INTO agents VALUES (@id, @type, @description)`,
  );
  const upsertCursor = db.prepare(
    `INSERT OR REPLACE INTO cursors VALUES (@hostId, @path, @ino, @birthMs, @offset, @model)`,
  );
  const selectCursors = db.prepare<[string], Cursor>(
    `SELECT path, ino, birth_ms AS birthMs, offset, model FROM cursors WHERE host_id = ?`,
  );
  const upsertThread = db.prepare(
    `INSERT OR REPLACE INTO threads VALUES (@id, @title, @projectId, @updatedAt)`,
  );
  const selectThreadVersions = db.prepare<
    [],
    { id: string; updatedAt: number }
  >(`SELECT id, updated_at AS updatedAt FROM threads`);
  const insertThreadSession = db.prepare(
    `INSERT OR IGNORE INTO thread_sessions VALUES (?, ?)`,
  );
  const upsertProject = db.prepare(
    `INSERT OR REPLACE INTO projects VALUES (?, ?, ?)`,
  );
  const upsertProvider = db.prepare(
    `INSERT OR REPLACE INTO providers VALUES (?, ?)`,
  );
  const selectRunningTotal = db.prepare<
    [string],
    TokenCounts & { seq: number }
  >(
    `SELECT seq, input, cache_read AS cacheRead, cache_write AS cacheWrite, output FROM running_totals WHERE session_id = ?`,
  );
  const upsertRunningTotal = db.prepare(
    `INSERT OR REPLACE INTO running_totals VALUES (@sessionId, @seq, @input, @cacheRead, @cacheWrite, @output)`,
  );
  const selectSessions = db.prepare<
    [],
    {
      id: string;
      cwd: string;
      threadId: string | null;
      threadProjectId: string | null;
    }
  >(
    `SELECT s.id, s.cwd, ts.thread_id AS threadId, t.project_id AS threadProjectId
     FROM sessions s LEFT JOIN thread_sessions ts ON ts.session_id = s.id LEFT JOIN threads t ON t.id = ts.thread_id`,
  );
  const linkSession = db.prepare(
    `UPDATE sessions SET thread_id = @threadId, project_id = @projectId WHERE id = @id AND (thread_id IS NOT @threadId OR project_id != @projectId)`,
  );

  const insertTitle = db.prepare(
    `INSERT OR REPLACE INTO session_titles VALUES (@sessionId, @title)`,
  );
  const deleteDaysFrom = db.prepare(`DELETE FROM daily WHERE day >= ?`);
  const summarizeDaysFrom = db.prepare(
    `INSERT INTO daily
     SELECT day, session_id, agent_id, model, COUNT(*), MAX(ts), MAX(priced), SUM(input), SUM(cache_read), SUM(cache_write_5m), SUM(cache_write_1h), SUM(output),
       SUM(cost_input), SUM(cost_cache_read), SUM(cost_cache_write_5m), SUM(cost_cache_write_1h), SUM(cost_output)
     FROM priced_responses WHERE ts >= ? GROUP BY day, session_id, agent_id, model`,
  );
  const summarizeFrom = db.transaction((ts: number) => {
    const midnight = new Date(ts).setHours(0, 0, 0, 0);
    deleteDaysFrom.run(localDay(midnight));
    summarizeDaysFrom.run(midnight);
  });
  summarizeFrom(0);
  let changedSince: number | null = null;

  const selectTotal = db.prepare<
    [object],
    UsageReport["total"] & { subagentCost: number; firstDay: string | null }
  >(
    `SELECT TOTAL(cost) AS cost, TOTAL(tokens) AS tokens, TOTAL(responses) AS responses,
       TOTAL(CASE WHEN agent_id IS NOT NULL THEN cost END) AS subagentCost, MIN(day) AS firstDay
     FROM usage WHERE ${IN_SCOPE}`,
  );
  const selectPreviousCost = db.prepare<[object], { cost: number }>(
    `SELECT TOTAL(cost) AS cost FROM usage WHERE ${IN_SCOPE}`,
  );
  const selectFirstDay = db.prepare<[], { day: string | null }>(
    `SELECT MIN(day) AS day FROM daily`,
  );
  const selectTokens = db.prepare<[object], Amounts>(
    `SELECT ${TOKEN_AMOUNTS} FROM usage WHERE ${IN_SCOPE}`,
  );
  const selectCosts = db.prepare<[object], Amounts>(
    `SELECT ${COST_AMOUNTS} FROM usage WHERE ${IN_SCOPE}`,
  );
  const selectDays = db.prepare<[object], UsageReport["days"][number]>(
    `SELECT day, project_id AS projectId, SUM(cost) AS cost
     FROM usage WHERE ${IN_SCOPE} GROUP BY 1, 2 ORDER BY 1`,
  );
  const selectProjects = db.prepare<
    [object],
    Omit<ProjectSpend, "outside" | "colorSlot"> & { outside: number }
  >(
    `SELECT u.*, p.name, p.outside FROM (SELECT project_id AS id, ${SPEND} FROM usage WHERE ${IN_PERIOD} AND ${OF_PROVIDER} GROUP BY project_id) u
     JOIN projects p ON p.id = u.id ORDER BY cost DESC, tokens DESC`,
  );
  const selectProviders = db.prepare<
    [object],
    UsageReport["providers"][number]
  >(
    `SELECT u.*, COALESCE(p.name, u.id) AS name FROM (SELECT provider AS id, ${SPEND} FROM usage WHERE ${IN_PERIOD} AND ${OF_PROJECT} GROUP BY provider) u
     LEFT JOIN providers p ON p.id = u.id ORDER BY cost DESC, tokens DESC`,
  );
  const selectProjectRanking = db.prepare<[number], { id: string }>(
    `SELECT project_id AS id FROM usage GROUP BY project_id ORDER BY SUM(cost) DESC LIMIT ?`,
  );
  const selectThreads = db.prepare<
    [object],
    Omit<UsageReport["threads"][number], "title"> & {
      title: string | null;
      cwd: string;
    }
  >(
    `SELECT u.*, t.id AS threadId, COALESCE(t.title, st.title) AS title, p.name AS projectName, (SELECT cwd FROM sessions WHERE COALESCE(thread_id, id) = u.id LIMIT 1) AS cwd
     FROM (SELECT thread_key AS id, project_id, ${SPEND}, TOTAL(CASE WHEN agent_id IS NOT NULL THEN cost END) AS subagentCost, MAX(last_at) AS lastAt
           FROM usage WHERE ${IN_SCOPE} GROUP BY thread_key ORDER BY cost DESC, tokens DESC LIMIT ${MAX_THREADS}) u
     JOIN projects p ON p.id = u.project_id LEFT JOIN threads t ON t.id = u.id LEFT JOIN session_titles st ON st.session_id = u.id ORDER BY cost DESC, tokens DESC`,
  );
  const modelsWhere = (where: string) =>
    db.prepare<
      [object],
      Omit<UsageReport["models"][number], "priced"> & { priced: number }
    >(
      `SELECT model, ${SPEND}, MAX(priced) AS priced FROM usage WHERE ${where} GROUP BY model ORDER BY cost DESC, tokens DESC`,
    );
  const selectModels = modelsWhere(IN_SCOPE);
  const selectThreadModels = modelsWhere(IN_THREAD);
  const selectAgentTypes = db.prepare<
    [object],
    UsageReport["agentTypes"][number]
  >(
    `SELECT CASE WHEN u.agent_id IS NULL THEN 'Main agent' ELSE COALESCE(a.type, 'subagent') END AS type, ${SPEND}, COUNT(DISTINCT u.agent_id) AS agents
     FROM usage u LEFT JOIN agents a ON a.id = u.agent_id WHERE ${IN_SCOPE} GROUP BY 1 ORDER BY cost DESC, tokens DESC`,
  );
  const selectThreadCosts = db.prepare<[object], Amounts>(
    `SELECT ${COST_AMOUNTS} FROM usage WHERE ${IN_THREAD}`,
  );
  const selectThreadAgents = db.prepare<
    [object],
    ThreadDetail["agents"][number]
  >(
    `SELECT u.agent_id AS id, COALESCE(a.type, 'subagent') AS type, a.description, ${SPEND}
     FROM usage u LEFT JOIN agents a ON a.id = u.agent_id WHERE ${IN_THREAD} AND u.agent_id IS NOT NULL
     GROUP BY u.agent_id ORDER BY cost DESC, tokens DESC LIMIT ${MAX_THREAD_AGENTS}`,
  );

  const rangeOf = (period: Period, today: string) => {
    if ("days" in period)
      return {
        from: period.days === null ? "" : firstDayOfPeriod(today, period.days),
        to: today,
      };
    const historyStart = selectFirstDay.get()?.day ?? today;
    const { from, to } = period;
    return {
      from: from === null || from < historyStart ? historyStart : from,
      to: to === null || to > today ? today : to,
    };
  };
  const withPriced = <Row extends { priced: number }>(rows: Row[]) =>
    rows.map((row) => ({ ...row, priced: row.priced === 1 }));

  const saveResponse = (response: ModelResponse): number => {
    if (insertResponse.run(response).changes === 0) return 0;
    changedSince = Math.min(changedSince ?? response.ts, response.ts);
    return 1;
  };

  return {
    cursors: (hostId: string) => selectCursors.all(hostId),

    ingest: db.transaction(
      (hostId: string, chunks: readonly LogChunk[]): number => {
        let added = 0;
        for (const { cursor, responses, sessions, agents, titles } of chunks) {
          for (const session of sessions) insertSession.run(session);
          for (const agent of agents) insertAgent.run(agent);
          for (const title of titles) insertTitle.run(title);
          for (const response of responses) added += saveResponse(response);
          upsertCursor.run({ hostId, ...cursor });
        }
        return added;
      },
    ),

    changedThreads(threads: readonly ThreadSnapshot[]): ThreadSnapshot[] {
      const versions = new Map(
        selectThreadVersions.all().map((row) => [row.id, row.updatedAt]),
      );
      return threads.filter(
        (thread) => versions.get(thread.id) !== thread.updatedAt,
      );
    },

    saveThread: db.transaction(
      (thread: ThreadSnapshot, sessionIds: readonly string[]) => {
        upsertThread.run(thread);
        for (const sessionId of sessionIds)
          insertThreadSession.run(sessionId, thread.id);
      },
    ),

    lastSeq: (sessionId: string): number =>
      selectRunningTotal.get(sessionId)?.seq ?? 0,

    saveRunningTotal: db.transaction((usage: RunningTotal): number => {
      const { sessionId, provider, seq, ts, model, total } = usage;
      const previous = selectRunningTotal.get(sessionId);
      if (
        previous !== undefined &&
        (seq <= previous.seq ||
          COUNTS.every((key) => total[key] === previous[key]))
      )
        return 0;
      const { cacheWrite, ...tokens } = tokensSince(previous, usage);
      insertSession.run({ id: sessionId, cwd: "", provider });
      upsertRunningTotal.run({ sessionId, seq, ...total });
      return saveResponse({
        id: `${sessionId}:${seq}`,
        sessionId,
        agentId: null,
        model,
        ts,
        ...tokens,
        cacheWrite5m: cacheWrite,
        cacheWrite1h: 0,
      });
    }),

    saveProviders: db.transaction((providers: readonly KnownProvider[]) => {
      for (const { id, name } of providers) upsertProvider.run(id, name);
    }),

    refresh: db.transaction((projects: readonly KnownProject[]) => {
      if (changedSince !== null) summarizeFrom(changedSince);
      changedSince = null;
      for (const project of projects)
        upsertProject.run(project.id, project.name, 0);
      for (const {
        id,
        cwd,
        threadId,
        threadProjectId,
      } of selectSessions.all()) {
        if (threadProjectId !== null) {
          linkSession.run({ id, threadId, projectId: threadProjectId });
          continue;
        }
        const project = projectOfFolder(cwd, projects);
        if (project.outside) upsertProject.run(project.id, project.name, 1);
        linkSession.run({ id, threadId: null, projectId: project.id });
      }
    }),

    report({ period, projectId, provider }: Scope, now: number): Usage {
      const today = localDay(now);
      const { from, to } = rangeOf(period, today);
      const scope = { from, to, projectId, provider };
      const { subagentCost, firstDay, ...total } = selectTotal.get(scope)!;
      const historyStart = selectFirstDay.get()?.day ?? today;
      const previousFrom =
        from === "" || from > to
          ? null
          : firstDayOfPeriod(from, daysInRange(from, to) + 1);
      const colorSlots = new Map(
        selectProjectRanking.all(COLOR_SLOTS).map(({ id }, slot) => [id, slot]),
      );
      return {
        from: from === "" ? (firstDay ?? today) : from,
        to,
        total,
        subagentCost,
        previousCost:
          previousFrom === null || previousFrom < historyStart
            ? null
            : selectPreviousCost.get({
                ...scope,
                from: previousFrom,
                to: firstDayOfPeriod(from, 2),
              })!.cost,
        tokens: selectTokens.get(scope)!,
        costs: selectCosts.get(scope)!,
        days: selectDays.all(scope),
        providers: selectProviders.all(scope),
        projects: selectProjects.all(scope).map((row) => ({
          ...row,
          outside: row.outside === 1,
          colorSlot: colorSlots.get(row.id) ?? null,
        })),
        threads: selectThreads.all(scope).map(({ title, cwd, ...row }) => ({
          ...row,
          title: title ?? shortenHome(cwd),
        })),
        models: withPriced(selectModels.all(scope)),
        agentTypes: selectAgentTypes.all(scope),
      };
    },

    thread(id: string, period: Period, now: number): ThreadDetail {
      const scope = { id, ...rangeOf(period, localDay(now)) };
      return {
        costs: selectThreadCosts.get(scope)!,
        models: withPriced(selectThreadModels.all(scope)),
        agents: selectThreadAgents.all(scope),
      };
    },
  };
}
