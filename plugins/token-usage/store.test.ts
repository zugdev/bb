import Database from "better-sqlite3";
import { expect, it } from "vitest";
import type { LogChunk, ModelResponse } from "./contract.js";
import type { KnownProject } from "./projects.js";
import { projectOfFolder } from "./projects.js";
import { createStore, MIGRATIONS } from "./store.js";

const NOW = new Date(2026, 11, 26, 12).getTime();
const DAY_MS = 24 * 60 * 60_000;

const PROJECTS: KnownProject[] = [
  {
    id: "proj_app",
    name: "app",
    personal: false,
    paths: ["/Users/me/prog/app"],
  },
  { id: "proj_personal", name: "Personal", personal: true, paths: [] },
];

function response(
  id: string,
  overrides: Partial<ModelResponse>,
): ModelResponse {
  return {
    id,
    sessionId: "s1",
    agentId: null,
    model: "claude-opus-5-6",
    ts: NOW,
    input: 0,
    cacheRead: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    output: 0,
    ...overrides,
  };
}

function chunk(
  path: string,
  responses: ModelResponse[],
  rest: Partial<LogChunk> = {},
): LogChunk {
  return {
    cursor: { path, ino: 1, birthMs: 1, offset: 10, model: null },
    responses,
    sessions: [],
    agents: [],
    titles: [],
    ...rest,
  };
}

function openStore() {
  const db = new Database(":memory:");
  for (const statement of MIGRATIONS) db.exec(statement);
  return createStore(db);
}

it("prices usage and splits it by project, thread, model and subagent", () => {
  const store = openStore();
  const main = response("r1", {
    cacheRead: 1e6,
    cacheWrite5m: 1e6,
    cacheWrite1h: 1e6,
    output: 1e6,
  });
  const added = store.ingest("host", [
    chunk("/a", [main, response("r2", { agentId: "a1", output: 1e6 })], {
      sessions: [
        { id: "s1", cwd: "/Users/me/prog/app" },
        { id: "s2", cwd: "/Users/me/prog/jet/tasks/1" },
      ],
      agents: [{ id: "a1", type: "Explore", description: "Find the parser" }],
    }),
    chunk("/fork", [
      main,
      response("r3", { sessionId: "s2", model: "mystery", output: 5 }),
    ]),
    chunk("/old", [response("r4", { ts: NOW - 10 * DAY_MS, output: 1e6 })]),
  ]);
  expect(added).toBe(4);
  store.saveThread(
    {
      id: "thr_1",
      title: "Fix the parser",
      projectId: "proj_app",
      updatedAt: 5,
    },
    ["s1"],
  );
  store.refresh(PROJECTS);

  const report = store.report({ days: 7, projectId: null }, NOW);
  expect(report).toMatchObject({
    from: "2026-12-20",
    to: "2026-12-26",
    total: { responses: 3 },
    subagentCost: 20,
    previousCost: null,
  });
  expect(report.costs).toEqual({
    input: 0,
    cacheRead: 0.2,
    cacheWrite5m: 5,
    cacheWrite1h: 8,
    output: 40,
  });
  expect(report.total.cost).toBeCloseTo(53.2);
  expect(report.projects).toMatchObject([
    { id: "proj_app", name: "app", outside: false, colorSlot: 0 },
    { id: "folder:jet", name: "jet", outside: true, cost: 0, tokens: 5 },
  ]);
  expect(report.threads).toMatchObject([
    {
      id: "thr_1",
      threadId: "thr_1",
      title: "Fix the parser",
      subagentCost: 20,
    },
    { id: "s2", threadId: null, title: "~/prog/jet/tasks/1" },
  ]);
  expect(report.models).toMatchObject([
    { model: "claude-opus-5-6", priced: true },
    { model: "mystery", priced: false, cost: 0 },
  ]);
  expect(report.agentTypes).toMatchObject([
    { type: "Main agent", agents: 0 },
    { type: "Explore", agents: 1, cost: 20 },
  ]);
  expect(store.report({ days: 5, projectId: "proj_app" }, NOW)).toMatchObject({
    previousCost: 0,
    total: { responses: 2 },
  });
  expect(store.thread("thr_1", null, NOW).agents).toMatchObject([
    { id: "a1", description: "Find the parser", cost: 20 },
  ]);
});

it("charges the long prompt price past a model's threshold", () => {
  const store = openStore();
  store.ingest("host", [
    chunk(
      "/a",
      [
        response("short", { model: "claude-haiku-5-5", cacheRead: 100_000 }),
        response("long", {
          model: "claude-haiku-5-5",
          input: 1,
          cacheRead: 100_000,
          sessionId: "s2",
        }),
      ],
      {
        sessions: [
          { id: "s1", cwd: "/a" },
          { id: "s2", cwd: "/a" },
        ],
      },
    ),
  ]);
  store.refresh([]);
  expect(store.thread("s1", null, NOW).costs.cacheRead).toBeCloseTo(0.001);
  expect(store.thread("s2", null, NOW).costs.cacheRead).toBeCloseTo(0.005);
});

it("reads only threads that changed", () => {
  const store = openStore();
  const thread = {
    id: "thr_1",
    title: "One",
    projectId: "proj_app",
    updatedAt: 5,
  };
  store.saveThread(thread, []);
  expect(store.changedThreads([thread])).toEqual([]);
  expect(store.changedThreads([{ ...thread, updatedAt: 6 }])).toHaveLength(1);
});

it.each([
  ["/Users/me/prog/app/src", "proj_app"],
  ["/Users/me/prog/app-two", "folder:app-two"],
  [
    "/Users/me/.bb/plugins/environment-git-worktree/host-data/worktrees/thr_x-1/app/src",
    "proj_app",
  ],
  [
    "/Users/me/.bb/plugins/environment-git-worktree/host-data/worktrees/thr_x-1/league",
    "folder:league",
  ],
  [
    "/Users/me/.bb/plugins/environment-personal-workspace/host-data/workspaces/thr_x",
    "proj_personal",
  ],
  ["C:\\Users\\me\\prog\\studio\\src", "folder:studio"],
  ["/Users/me", "folder:Home folder"],
])("puts %s in %s", (cwd, id) => {
  expect(projectOfFolder(cwd, PROJECTS).id).toBe(id);
});

it("adds later responses to a day it already summarized and titles outside sessions", () => {
  const store = openStore();
  store.ingest("host", [
    chunk("/a", [response("r1", { output: 1e6 })], {
      sessions: [{ id: "s1", cwd: "/Users/me/prog/jet" }],
    }),
  ]);
  store.refresh(PROJECTS);
  store.ingest("host", [
    chunk("/a", [response("r2", { ts: NOW + 1, output: 1e6 })], {
      titles: [{ sessionId: "s1", title: "Hang punctuation" }],
    }),
  ]);
  store.refresh(PROJECTS);
  expect(store.report({ days: 1, projectId: null }, NOW)).toMatchObject({
    total: { cost: 40, responses: 2 },
    threads: [{ title: "Hang punctuation", cost: 40, lastAt: NOW + 1 }],
  });
});
