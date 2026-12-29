import { describe, expect, it, vi } from "vitest";
import {
  createDeviceCredentialStore,
  type DeviceFetch,
} from "../src/device-access.js";
import {
  createPairedConnectCredentialStore,
  pairServer,
} from "../src/server-pairing.js";

const BROTHER = "https://brother.getbb.app";

function setup(options: { encrypted?: boolean } = {}) {
  const files = new Map<string, Buffer>();
  const args = {
    encryption: {
      isEncryptionAvailable: () => options.encrypted ?? true,
      encryptString: (plain: string) => Buffer.from(plain).reverse(),
      decryptString: (sealed: Buffer) =>
        Buffer.from(sealed).reverse().toString(),
    },
    fs: {
      async readFile(path: string) {
        const file = files.get(path);
        if (file === undefined) throw new Error("ENOENT");
        return file;
      },
      async rm(path: string) {
        files.delete(path);
      },
      async writeFile(path: string, data: Buffer) {
        files.set(path, data);
      },
    },
    userDataPath: "/user-data",
  };
  const connectStore = createPairedConnectCredentialStore(args);
  const deviceStore = createDeviceCredentialStore(args);
  return {
    connectStore,
    deviceStore,
    pair: (serverUrl: string, fetchImpl: DeviceFetch) =>
      pairServer({
        code: "ABCD-1234",
        connectBaseUrl: "https://getbb.app",
        connectStore,
        deviceStore,
        fetchImpl,
        label: "Laptop",
        serverUrl,
      }),
  };
}

function redeemed(handle: string): Response {
  return Response.json({
    credential: `bbcm_${handle}`,
    machineId: `machine-${handle}`,
    serverUrl: `https://${handle}.getbb.app`,
  });
}

describe("pairServer", () => {
  it("keeps one credential per getbb.app server", async () => {
    const { connectStore, pair } = setup();
    const fetchImpl = vi
      .fn<DeviceFetch>()
      .mockResolvedValueOnce(redeemed("brother"))
      .mockResolvedValueOnce(redeemed("friend"));

    await expect(pair(BROTHER, fetchImpl)).resolves.toEqual({ ok: true });
    await expect(pair("https://friend.getbb.app", fetchImpl)).resolves.toEqual({
      ok: true,
    });

    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://getbb.app/api/connect/redeem-machine",
    );
    expect((await connectStore.read(BROTHER))?.credential).toBe("bbcm_brother");
    await connectStore.remove(BROTHER);
    expect(await connectStore.read(BROTHER)).toBeNull();
    expect(
      (await connectStore.read("https://friend.getbb.app"))?.credential,
    ).toBe("bbcm_friend");
  });

  it("explains a rejected code and stores nothing", async () => {
    const { connectStore, pair } = setup();
    await expect(
      pair(BROTHER, async () =>
        Response.json({ error: "expired" }, { status: 410 }),
      ),
    ).resolves.toMatchObject({
      ok: false,
      message: expect.stringContaining("expired"),
    });
    expect(await connectStore.read(BROTHER)).toBeNull();
  });

  it("does not spend the code when the keychain is unavailable", async () => {
    const { pair } = setup({ encrypted: false });
    const fetchImpl = vi.fn<DeviceFetch>();
    await expect(pair(BROTHER, fetchImpl)).resolves.toMatchObject({
      ok: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends a direct server's code to that server and never to bb Connect", async () => {
    const { connectStore, deviceStore, pair } = setup();
    const direct = "https://box.tail1234.ts.net";
    const fetchImpl = vi.fn<DeviceFetch>(async () =>
      Response.json({
        kind: "device",
        credential: { id: "acc_1" },
        accessToken: "bbt_1",
        accessTokenExpiresAt: 10_000_000,
      }),
    );
    await expect(pair(direct, fetchImpl)).resolves.toEqual({ ok: true });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `${direct}/api/v1/access/pairings/redeem`,
    ]);
    expect((await deviceStore.read(direct))?.credentialId).toBe("acc_1");
    expect(await connectStore.read(direct)).toBeNull();
  });
});
