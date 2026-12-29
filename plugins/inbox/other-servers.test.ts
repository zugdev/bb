import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseOtherServers } from "./other-servers";
import plugin from "./server";

const remoteThread = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  projectId: "proj_1",
  title: id,
  titleFallback: null,
  status: "idle",
  runtime: { displayStatus: "idle" },
  hasPendingInteraction: false,
  lastReadAt: 100,
  latestAttentionAt: 100,
  archivedAt: null,
  ...overrides,
});

function serveThreads(threads: readonly unknown[]) {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", async (address: string) => {
    const url = new URL(address);
    requests.push(url);
    const offset = Number(url.searchParams.get("offset"));
    const limit = Number(url.searchParams.get("limit"));
    return Response.json(threads.slice(offset, offset + limit));
  });
  return requests;
}

async function loadInbox(otherServers: string) {
  const { bb, harness } = createFakePluginHost({
    pluginId: "inbox",
    settings: { otherServers },
  });
  await plugin(bb);
  return harness;
}

async function readThreads(otherServers: string, archived = false) {
  const harness = await loadInbox(otherServers);
  return harness.callRpc("otherServerThreads", { server: "Work", archived });
}

afterEach(() => vi.unstubAllGlobals());

describe("parseOtherServers", () => {
  it("reads a server per line with an optional filter", () => {
    expect(
      parseOtherServers(
        "Friend | https://friend.example/ \n\nWork|http://work.example:8080|people = Ana Lima",
      ),
    ).toEqual([
      {
        name: "Friend",
        error: null,
        url: "https://friend.example",
        filter: null,
      },
      {
        name: "Work",
        error: null,
        url: "http://work.example:8080",
        filter: { field: "people", value: "Ana Lima" },
      },
    ]);
  });

  it("keeps lines it can't use, with the reason", () => {
    expect(
      parseOtherServers(
        [
          "https://no-name.example",
          "File | file:///etc/passwd",
          "Work | https://work.example | people",
          "Work | https://other.example",
        ].join("\n"),
      ),
    ).toEqual([
      {
        name: "https://no-name.example",
        error: "Write this server as Name | https://address",
      },
      {
        name: "File | file:///etc/passwd",
        error: "Write this server as Name | https://address",
      },
      { name: "Work", error: "Write the filter as field=value" },
      {
        name: "Work | https://other.example",
        error: "Another server is named Work",
      },
    ]);
  });
});

describe("other server threads", () => {
  it("reads every page and shows the newest thread first", async () => {
    const threads = Array.from({ length: 1_001 }, (_, index) =>
      remoteThread(`thr_${index}`, { latestAttentionAt: index }),
    );
    const requests = serveThreads(threads);
    const result = await readThreads("Work | https://work.example");
    expect(requests.map((url) => url.searchParams.get("offset"))).toEqual([
      "0",
      "1000",
    ]);
    expect(result).toMatchObject({ error: null });
    expect(result).toHaveProperty("threads.length", 1_001);
    expect(result).toHaveProperty("threads.0", {
      id: "thr_1000",
      title: "thr_1000",
      url: "https://work.example/projects/proj_1/threads/thr_1000",
      timestamp: 1_000,
      dot: "done",
    });
  });

  it("lists archived threads by when they were archived", async () => {
    const requests = serveThreads([
      remoteThread("old", { archivedAt: 200, latestAttentionAt: 900 }),
      remoteThread("new", { archivedAt: 300 }),
    ]);
    expect(
      await readThreads("Work | https://work.example", true),
    ).toMatchObject({
      threads: [
        { id: "new", timestamp: 300 },
        { id: "old", timestamp: 200 },
      ],
    });
    expect(requests[0]?.searchParams.get("archived")).toBe("true");
  });

  it("stops when a server ignores the offset", async () => {
    const page = Array.from({ length: 1_000 }, (_, index) =>
      remoteThread(`thr_${index}`),
    );
    const fetchPage = vi.fn(async () => Response.json(page));
    vi.stubGlobal("fetch", fetchPage);
    const result = await readThreads("Work | https://work.example");
    expect(result).toHaveProperty("threads.length", 1_000);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("filters on a whole value anywhere inside the field", async () => {
    serveThreads([
      remoteThread("mine", { people: [{ name: "Bot" }, { name: "Ana" }] }),
      remoteThread("similar-name", { people: [{ name: "Anabel" }] }),
      remoteThread("other-field", { title: "Ana" }),
    ]);
    const result = await readThreads(
      "Work | https://work.example | people=Ana",
    );
    expect(result).toMatchObject({ threads: [{ id: "mine" }] });
    expect(result).toHaveProperty("threads.length", 1);
  });

  it("gives each thread the dot the Inbox would", async () => {
    const unread = { lastReadAt: null };
    serveThreads([
      remoteThread("read"),
      remoteThread("finished", unread),
      remoteThread("failed", { ...unread, status: "error" }),
      remoteThread("asking", {
        status: "active",
        runtime: { displayStatus: "active" },
        hasPendingInteraction: true,
      }),
      remoteThread("running", {
        ...unread,
        status: "active",
        runtime: { displayStatus: "active" },
      }),
    ]);
    const result = await readThreads("Work | https://work.example");
    expect(result).toMatchObject({
      threads: [
        { id: "read", dot: null },
        { id: "finished", dot: "done" },
        { id: "failed", dot: "failed" },
        { id: "asking", dot: "waiting" },
        { id: "running", dot: "working" },
      ],
    });
  });

  it.each([
    [
      "a sign-in page",
      async () => new Response("Sign in", { status: 401 }),
      "This server asks for a sign-in",
    ],
    [
      "a redirect",
      async () =>
        new Response(null, { status: 302, headers: { location: "/login" } }),
      "This server asks for a sign-in",
    ],
    [
      "a server error",
      async () => new Response("no", { status: 502 }),
      "This server answered 502",
    ],
    [
      "a page that isn't bb",
      async () => new Response("<html>"),
      "This address didn't answer like a bb server",
    ],
    [
      "an unreachable server",
      async () => {
        throw new TypeError("fetch failed", {
          cause: new Error("getaddrinfo ENOTFOUND work.example"),
        });
      },
      "Couldn't connect: getaddrinfo ENOTFOUND work.example",
    ],
    [
      "no answer",
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      "No answer in 30 seconds",
    ],
  ])("explains %s", async (_case, respond, error) => {
    vi.stubGlobal("fetch", respond);
    expect(await readThreads("Work | https://work.example")).toMatchObject({
      error,
      threads: [],
    });
  });

  it("lists every server from the CLI and reports the ones that fail", async () => {
    vi.stubGlobal("fetch", async (address: string) =>
      address.startsWith("https://work.example/")
        ? Response.json([remoteThread("thr_1", { title: "Fix login" })])
        : new Response("Sign in", { status: 401 }),
    );
    const harness = await loadInbox(
      "Work | https://work.example\nFriend | https://friend.example",
    );
    expect(await harness.runCli(["other-servers"])).toMatchObject({
      exitCode: 1,
      stdout:
        "Work\tread\tFix login\thttps://work.example/projects/proj_1/threads/thr_1",
      stderr: "Friend: This server asks for a sign-in",
    });
  });
});
