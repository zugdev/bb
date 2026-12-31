import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "./server";

const WORK_THREADS = "https://work.example/api/v1/threads";
const THREAD = { server: "Work", threadId: "thr_1" };

const remoteThread = {
  id: "thr_1",
  projectId: "proj_1",
  title: "Fix login",
  titleFallback: null,
  runtime: { displayStatus: "active" },
  lastReadAt: 50,
  latestAttentionAt: 100,
  archivedAt: null,
  queuedMessageCount: 2,
};

const message = (id: string, role: "user" | "assistant", text = id) => ({
  kind: "conversation",
  id,
  role,
  text,
  attachments: null,
});

const command = (id: string, status: string, title: string) => ({
  kind: "work",
  workKind: "command",
  id,
  status,
  presentation: {
    label: { pending: "Running command", completed: "Ran command" },
    title,
  },
});

const timelinePage = (
  rows: readonly unknown[],
  olderCursor: { anchorSeq: number; anchorId: string } | null = null,
) => ({ rows, timelinePage: { olderCursor } });

interface RemoteRequest {
  method: string;
  url: URL;
  body: unknown;
}

function serve(respond: (request: RemoteRequest) => unknown) {
  const requests: RemoteRequest[] = [];
  vi.stubGlobal("fetch", async (address: string, init: RequestInit = {}) => {
    const request = {
      method: init.method ?? "GET",
      url: new URL(address),
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    };
    requests.push(request);
    const answer = respond(request);
    return answer instanceof Response ? answer : Response.json(answer);
  });
  return requests;
}

function serveThread(
  timeline: (query: URLSearchParams) => unknown,
  interactions: readonly unknown[] = [],
) {
  return serve(({ url }) => {
    if (url.pathname.endsWith("/timeline")) return timeline(url.searchParams);
    if (url.pathname.endsWith("/interactions")) return interactions;
    return remoteThread;
  });
}

async function loadInbox() {
  const { bb, harness } = createFakePluginHost({
    pluginId: "inbox",
    settings: { otherServers: "Work | https://work.example" },
  });
  await plugin(bb);
  return harness;
}

const readTimeline = async (pageCount = 1) =>
  (await loadInbox()).callRpc("otherServerTimeline", { ...THREAD, pageCount });

afterEach(() => vi.unstubAllGlobals());

describe("other server timeline", () => {
  it("describes the thread and whether it needs an answer", async () => {
    serveThread(() => timelinePage([]), [{ status: "pending" }]);
    expect(await readTimeline()).toEqual({
      error: null,
      timeline: {
        title: "Fix login",
        url: "https://work.example/projects/proj_1/threads/thr_1",
        isRunning: true,
        isUnread: true,
        isWaitingForAnswer: true,
        isArchived: false,
        queuedMessageCount: 2,
        hasEarlierItems: false,
        items: [],
      },
    });
  });

  it("groups the work between messages and keeps errors visible", async () => {
    serveThread(() =>
      timelinePage([
        {
          ...message("ask", "user"),
          attachments: {
            imageUrls: ["https://example.com/a.png"],
            localImagePaths: ["image-1.png"],
            localFiles: 2,
          },
        },
        command("run", "completed", "pnpm test\n--watch"),
        {
          kind: "system",
          id: "thought",
          systemKind: "operation",
          title: "Thought for 2s",
          detail: "secret reasoning",
          status: "completed",
        },
        {
          kind: "work",
          id: "search",
          workKind: "web-search",
          status: "error",
          query: "bb",
        },
        message("reply", "assistant"),
        {
          kind: "system",
          id: "limit",
          systemKind: "error",
          title: "Rate limit",
          detail: "Try later",
          status: "error",
        },
        {
          kind: "turn",
          id: "turn",
          turnId: "t1",
          sourceSeqStart: 4,
          sourceSeqEnd: 9,
          summaryCount: 7,
          children: null,
        },
        command("again", "pending", "pnpm build"),
      ]),
    );
    expect(await readTimeline()).toHaveProperty("timeline.items", [
      {
        kind: "message",
        id: "ask",
        role: "user",
        text: "ask",
        images: ["https://example.com/a.png", "image-1.png"],
        fileCount: 2,
      },
      {
        kind: "steps",
        id: "run",
        steps: [
          {
            id: "run",
            label: "Ran command",
            detail: "pnpm test",
            state: "done",
          },
          {
            id: "thought",
            label: "Thought for 2s",
            detail: null,
            state: "done",
          },
          { id: "search", label: "web search", detail: "bb", state: "failed" },
        ],
      },
      {
        kind: "message",
        id: "reply",
        role: "assistant",
        text: "reply",
        images: [],
        fileCount: 0,
      },
      { kind: "error", id: "limit", text: "Rate limit\nTry later" },
      {
        kind: "turn",
        id: "turn",
        stepCount: 7,
        turn: { turnId: "t1", sourceSeqStart: 4, sourceSeqEnd: 9 },
      },
      {
        kind: "steps",
        id: "again",
        steps: [
          {
            id: "again",
            label: "Running command",
            detail: "pnpm build",
            state: "running",
          },
        ],
      },
    ]);
  });

  it("reads as many pages back as asked, oldest message first", async () => {
    const pages: Record<string, unknown> = {
      latest: timelinePage([message("c", "assistant")], {
        anchorSeq: 20,
        anchorId: "b",
      }),
      b: timelinePage([message("b", "user")], { anchorSeq: 10, anchorId: "a" }),
      a: timelinePage([message("a", "user")]),
    };
    const requests = serveThread(
      (query) => pages[query.get("beforeAnchorId") ?? "latest"],
    );
    const twoPages = await readTimeline(2);
    expect(twoPages).toMatchObject({
      timeline: { hasEarlierItems: true, items: [{ id: "b" }, { id: "c" }] },
    });
    expect(
      requests.map(({ url }) => url.searchParams.get("beforeAnchorSeq")),
    ).toContain("20");
    expect(await readTimeline(9)).toMatchObject({
      timeline: {
        hasEarlierItems: false,
        items: [{ id: "a" }, { id: "b" }, { id: "c" }],
      },
    });
  });

  it("passes on the reason a server gives", async () => {
    serve(() =>
      Response.json({ message: "Thread not found" }, { status: 404 }),
    );
    expect(await readTimeline()).toEqual({
      error: "This server answered 404: Thread not found",
      timeline: null,
    });
  });

  it("reads every page of a collapsed turn", async () => {
    const requests = serve(({ url }) =>
      url.searchParams.has("beforeCursor")
        ? { rows: [message("first", "assistant")], olderCursor: null }
        : { rows: [message("last", "assistant")], olderCursor: "older" },
    );
    const harness = await loadInbox();
    expect(
      await harness.callRpc("otherServerTurnItems", {
        ...THREAD,
        turn: { turnId: "t1", sourceSeqStart: 4, sourceSeqEnd: 9 },
      }),
    ).toMatchObject({ error: null, items: [{ id: "first" }, { id: "last" }] });
    expect(requests[0]?.url.href).toBe(
      `${WORK_THREADS}/thr_1/timeline/turn-summary-details?deferContent=true&turnId=t1&sourceSeqStart=4&sourceSeqEnd=9`,
    );
  });
});

describe("other server writes", () => {
  it("sends the message once", async () => {
    const requests = serve(() => ({ delivery: "sent" }));
    const harness = await loadInbox();
    expect(
      await harness.callRpc("sendToOtherServerThread", {
        ...THREAD,
        text: "Ship it",
        mode: "steer-if-active",
        model: "large",
        reasoningLevel: "high",
      }),
    ).toEqual({ error: null });
    expect(requests).toEqual([
      {
        method: "POST",
        url: new URL(`${WORK_THREADS}/thr_1/send`),
        body: {
          input: [{ type: "text", text: "Ship it", mentions: [] }],
          mode: "steer-if-active",
          model: "large",
          reasoningLevel: "high",
        },
      },
    ]);
  });

  it.each([
    [true, "archive-all"],
    [false, "unarchive"],
  ])("sets archived to %s", async (archived, route) => {
    const requests = serve(() => ({ ok: true }));
    const harness = await loadInbox();
    expect(
      await harness.callRpc("setOtherServerThreadArchived", {
        ...THREAD,
        archived,
      }),
    ).toEqual({ error: null });
    expect(requests).toEqual([
      {
        method: "POST",
        url: new URL(`${WORK_THREADS}/thr_1/${route}`),
        body: null,
      },
    ]);
  });

  it("marks the thread read", async () => {
    const requests = serve(() => remoteThread);
    const harness = await loadInbox();
    await harness.callRpc("markOtherServerThreadRead", THREAD);
    expect(requests).toEqual([
      {
        method: "POST",
        url: new URL(`${WORK_THREADS}/thr_1/read`),
        body: null,
      },
    ]);
  });
});

describe("other server commands", () => {
  it("prints a thread", async () => {
    serveThread(() =>
      timelinePage([
        message("a", "user", "Fix it"),
        command("run", "completed", "ls"),
        message("b", "assistant", "Done"),
      ]),
    );
    const harness = await loadInbox();
    expect(
      await harness.runCli(["other-server-thread", "Work", "thr_1"]),
    ).toMatchObject({
      exitCode: 0,
      stdout:
        "Fix login\n\nhttps://work.example/projects/proj_1/threads/thr_1\n\nuser: Fix it\n\nsteps: 1\n\nassistant: Done",
    });
  });

  it("fails when the message doesn't arrive", async () => {
    serve(() => new Response("no", { status: 502 }));
    const harness = await loadInbox();
    expect(
      await harness.runCli(["other-server-send", "Work", "thr_1", "Hi"]),
    ).toMatchObject({ exitCode: 1, stderr: "This server answered 502" });
    expect(
      await harness.runCli(["other-server-send", "Home", "thr_1", "Hi"]),
    ).toMatchObject({
      exitCode: 1,
      stderr: "No server is named Home in the Inbox settings",
    });
  });
});
