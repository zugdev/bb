import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "./server";

const API = "https://work.example/api/v1";
const PNG = new Uint8Array([137, 80, 78, 71]);

function serve(respond: (url: URL, body: unknown) => Response) {
  const addresses: string[] = [];
  vi.stubGlobal("fetch", async (address: string, init: RequestInit = {}) => {
    addresses.push(address);
    return respond(
      new URL(address),
      typeof init.body === "string" ? JSON.parse(init.body) : null,
    );
  });
  return addresses;
}

async function loadInbox() {
  const { bb, harness } = createFakePluginHost({
    pluginId: "inbox",
    settings: { otherServers: "Work | https://work.example" },
  });
  await plugin(bb);
  return harness;
}

const readImage = async (path: string, server = "Work") =>
  (await loadInbox()).fetchHttp(
    "GET",
    `/other-server-image?${new URLSearchParams({ server, threadId: "thr_1", path })}`,
  );

const png = () =>
  new Response(PNG, { headers: { "content-type": "image/png" } });

afterEach(() => vi.unstubAllGlobals());

describe("other server images", () => {
  it.each([
    ["/home/me/a b.png", "home/me/a%20b.png"],
    ["C:\\shots\\a.png", "C%3A/shots/a.png"],
  ])("reads %s from the thread's machine", async (path, encoded) => {
    const addresses = serve(png);
    const response = await readImage(path);
    expect(addresses).toEqual([`${API}/threads/thr_1/host-files/${encoded}`]);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-security-policy")).toContain(
      "sandbox",
    );
  });

  it("reads an attachment from the thread's project", async () => {
    const addresses = serve((url) =>
      url.pathname.endsWith("/content")
        ? png()
        : Response.json({ projectId: "proj_1" }),
    );
    expect((await readImage("image 1.png")).status).toBe(200);
    expect(addresses.at(-1)).toBe(
      `${API}/projects/proj_1/attachments/content?path=image+1.png`,
    );
  });

  it("refuses files that aren't images and unknown servers", async () => {
    const addresses = serve(
      () =>
        new Response("<script></script>", {
          headers: { "content-type": "text/html" },
        }),
    );
    expect((await readImage("/home/me/page.html")).status).toBe(415);
    expect((await readImage("/home/me/a.png", "Other")).status).toBe(404);
    expect(addresses).toHaveLength(1);
  });
});

describe("other server previews", () => {
  const input = {
    server: "Work",
    threadId: "thr_1",
    file: "reports/a.html",
    source: "thread-storage",
  };

  it("asks that server to embed the page's images", async () => {
    const bodies: unknown[] = [];
    const addresses = serve((_url, body) => {
      bodies.push(body);
      return Response.json({
        ok: true,
        result: { kind: "html", content: "<p>Hi</p>", sha256: "x" },
      });
    });
    expect(
      await (await loadInbox()).callRpc("otherServerPreview", input),
    ).toEqual({ error: null, preview: { kind: "html", content: "<p>Hi</p>" } });
    expect(addresses).toEqual([`${API}/plugins/inline-vis/rpc/preparePreview`]);
    expect(bodies).toEqual([
      {
        threadId: "thr_1",
        file: "reports/a.html",
        source: "thread-storage",
        embedAssets: true,
      },
    ]);
  });

  it("says when the file is gone", async () => {
    serve(() =>
      Response.json({ ok: true, result: { kind: "not-found", file: "a" } }),
    );
    expect(
      await (await loadInbox()).callRpc("otherServerPreview", input),
    ).toEqual({
      error: "reports/a.html is no longer on Work",
      preview: null,
    });
  });
});
