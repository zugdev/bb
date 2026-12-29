import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "./server";

const FRIEND_URL = "https://friend.getbb.app";
const REDEEM_URL = "https://getbb.app/api/connect/redeem-machine";
const SERVERS = [
  `Friend | ${FRIEND_URL}`,
  "Work | https://work.example",
  "Other | https://other.getbb.app",
].join("\n");

function serveConnect({ accepted = "secret" } = {}) {
  const requests: { url: string; credential: string | null }[] = [];
  vi.stubGlobal("fetch", async (address: string, init?: RequestInit) => {
    const credential = new Headers(init?.headers).get("x-bb-connect-machine");
    requests.push({ url: address, credential });
    if (address === REDEEM_URL) {
      const { code } = JSON.parse(String(init?.body));
      return code === "ABCD-2345"
        ? Response.json({
            credential: "secret",
            machineId: "machine_1",
            serverUrl: FRIEND_URL,
          })
        : Response.json({ error: "invalid-code" }, { status: 404 });
    }
    return address.startsWith(FRIEND_URL) && credential === accepted
      ? Response.json([])
      : new Response("Sign in", { status: 401 });
  });
  return requests;
}

async function loadInbox() {
  const { bb, harness } = createFakePluginHost({
    pluginId: "inbox",
    settings: { otherServers: SERVERS },
  });
  await plugin(bb);
  const readThreads = (server: string) =>
    harness.callRpc("otherServerThreads", { server, archived: false });
  return { harness, readThreads };
}

afterEach(() => vi.unstubAllGlobals());

describe("pairing another server", () => {
  it("asks for a code only where one works", async () => {
    serveConnect();
    const { readThreads } = await loadInbox();
    expect(await readThreads("Friend")).toMatchObject({
      needsPairingCode: true,
    });
    expect(await readThreads("Work")).toMatchObject({
      error: "This server asks for a sign-in",
      needsPairingCode: false,
    });
  });

  it("signs in to that server and keeps the credential from the others", async () => {
    const requests = serveConnect();
    const { harness, readThreads } = await loadInbox();
    expect(
      await harness.runCli(["other-server-pair", "Friend", "ABCD-2345"]),
    ).toMatchObject({ exitCode: 0, stdout: "Paired" });
    expect(await readThreads("Friend")).toMatchObject({
      error: null,
      needsPairingCode: false,
    });
    await readThreads("Work");
    await readThreads("Other");
    const receivers = requests
      .filter(({ credential }) => credential !== null)
      .map(({ url }) => new URL(url).origin);
    expect(new Set(receivers)).toEqual(new Set([FRIEND_URL]));
  });

  it("explains a code bb Connect refuses", async () => {
    serveConnect();
    const { harness } = await loadInbox();
    expect(
      await harness.callRpc("pairOtherServer", {
        server: "Friend",
        code: "WRNG-CODE",
      }),
    ).toMatchObject({ error: expect.stringContaining("recognize that code") });
  });

  it("doesn't keep a code for a different account", async () => {
    serveConnect({ accepted: "another-secret" });
    const { harness, readThreads } = await loadInbox();
    expect(
      await harness.callRpc("pairOtherServer", {
        server: "Friend",
        code: "ABCD-2345",
      }),
    ).toEqual({ error: "That code doesn't open Friend" });
    expect(await readThreads("Friend")).toMatchObject({
      needsPairingCode: true,
    });
  });

  it("never spends a code on a server outside getbb.app", async () => {
    const requests = serveConnect();
    const { harness } = await loadInbox();
    expect(
      await harness.callRpc("pairOtherServer", {
        server: "Work",
        code: "ABCD-2345",
      }),
    ).toEqual({ error: "Pairing codes only work for getbb.app servers" });
    expect(requests).toEqual([]);
  });
});
