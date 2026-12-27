import { afterEach, describe, expect, it, vi } from "vitest";
import { isMixerFileName, mixerFileUrl, openMix, readPart } from "./mixer-file";
import { FILE, mixerFile, serve, THREAD_ID } from "./test-mix";

afterEach(() => vi.unstubAllGlobals());

const url = mixerFileUrl(THREAD_ID, FILE);
const { signal } = new AbortController();

function textOf(sounds: readonly (ArrayBuffer | null)[]): (string | null)[] {
  return sounds.map((sound) =>
    sound === null ? null : new TextDecoder().decode(sound),
  );
}

describe("a mixer file", () => {
  it("opens with one request and reads all strips of a part with another", async () => {
    const answer = serve(
      mixerFile({ points: [{ bar: 3, beat: 2, text: "Louder snare" }] }),
    );
    const mix = await openMix(url, signal);
    expect(mix.secondsPerBar).toBe(2);
    expect(mix.points).toEqual([
      { bar: 3, seconds: 4.5, text: "Louder snare" },
    ]);
    expect(mix.versions[1].strips[0].decibels[0]).toBeCloseTo(-15.53, 2);
    expect(textOf(await readPart(mix, mix.versions[1], 6, signal))).toEqual([
      "New mix/Kick/6",
      "New mix/Snare/6",
      "New mix/guitar/6",
    ]);
    expect(answer).toHaveBeenCalledTimes(2);
  });

  it("reads an index that is longer than the first request", async () => {
    const answer = serve(mixerFile({ seconds: 6000 }));
    const mix = await openMix(url, signal);
    expect(mix.seconds).toBe(6000);
    expect(answer).toHaveBeenCalledTimes(2);
  });

  it("keeps every read out of the browser's cache, which cuts overlapping ranges short", async () => {
    const answer = serve(mixerFile({ seconds: 6000 }));
    const mix = await openMix(url, signal);
    await readPart(mix, mix.versions[0], 0, signal);
    expect(answer.mock.calls.map(([, init]) => init?.cache)).toEqual([
      "no-store",
      "no-store",
      "no-store",
    ]);
  });

  it("answers silence for a part that a version doesn't have", async () => {
    serve(mixerFile());
    const mix = await openMix(url, signal);
    expect(await readPart(mix, mix.versions[0], 99, signal)).toEqual([
      null,
      null,
    ]);
  });

  it("refuses other files", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 404 }));
    await expect(openMix(url, signal)).rejects.toThrow("404");
    serve(new Uint8Array(2000).fill(255));
    await expect(openMix(url, signal)).rejects.toThrow("mixer file");
  });
});

it.each([
  ["mixer-20261226-050000.mixer", true],
  ["../song.mixer", false],
  ["folder/song.mixer", false],
  [".mixer", false],
  ["song.html", false],
])("takes %s as a name: %s", (name, valid) => {
  expect(isMixerFileName(name)).toBe(valid);
});
