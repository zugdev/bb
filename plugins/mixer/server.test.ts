import {
  createFakePluginHost,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import plugin from "./server";
import { FILE, THREAD_ID } from "./test-mix";

const kick = { key: "20", name: "Kick", db: 2, muted: false, soloed: false };
const levels = [{ version: "New mix", faders: [kick] }];
const mixer = { threadId: THREAD_ID, file: FILE };

let { bb, harness } = createFakePluginHost({ pluginId: "mixer" });

beforeEach(async () => {
  ({ bb, harness } = createFakePluginHost({ pluginId: "mixer" }));
  await plugin(bb);
});

describe("levels", () => {
  it("are kept for each mixer until nothing is changed", async () => {
    expect(await harness.callRpc("readLevels", mixer)).toEqual([]);
    await harness.callRpc("saveLevels", { ...mixer, levels });
    expect(await harness.callRpc("readLevels", mixer)).toEqual(levels);
    expect(
      await harness.callRpc("readLevels", { ...mixer, file: "other.mixer" }),
    ).toEqual([]);
    await harness.callRpc("saveLevels", { ...mixer, levels: [] });
    expect(await bb.storage.kv.list()).toEqual([]);
  });

  it("are refused for another file or outside the fader's travel", async () => {
    await expect(
      harness.callRpc("readLevels", { ...mixer, file: "../secret" }),
    ).rejects.toThrow();
    await expect(
      harness.callRpc("saveLevels", {
        ...mixer,
        levels: [{ version: "New mix", faders: [{ ...kick, db: 30 }] }],
      }),
    ).rejects.toThrow();
  });

  it("go with their thread", async () => {
    await harness.callRpc("saveLevels", { ...mixer, levels });
    await harness.callRpc("saveLevels", {
      ...mixer,
      threadId: "thr_2",
      levels,
    });
    await harness.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: THREAD_ID }),
    });
    expect(await bb.storage.kv.list()).toEqual([`levels/thr_2/${FILE}`]);
  });
});

describe("bb mixer levels", () => {
  it("prints what was changed", async () => {
    const run = (...options: string[]) =>
      harness.runCli(["levels", FILE, "--thread", THREAD_ID, ...options]);
    expect((await run()).stdout).toContain("where the mix has it");
    await harness.callRpc("saveLevels", { ...mixer, levels });
    expect((await run()).stdout).toContain("New mix: Kick +2.0 dB");
    expect(JSON.parse((await run("--json")).stdout ?? "")).toEqual(levels);
  });

  it("says how to name a mixer", async () => {
    const { exitCode, stderr } = await harness.runCli(["levels", "song.html"]);
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("--thread");
  });
});
