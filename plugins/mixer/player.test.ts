import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mixerFileUrl, openMix } from "./mixer-file";
import { Player } from "./player";
import { playIntoTestAudio, type PlayedSound } from "./test-audio";
import { FILE, mixerFile, serve, THREAD_ID } from "./test-mix";

let played: PlayedSound[];
let player: Player;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  played = playIntoTestAudio();
  serve(mixerFile());
  const mix = await openMix(mixerFileUrl(THREAD_ID, FILE));
  const { Player: FreshPlayer } = await import("./player");
  player = new FreshPlayer(mix, [{}, {}]);
});

afterEach(() => {
  player.release();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function pass(seconds: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(seconds * 1000);
}

function soundsOf(strip: string) {
  return played
    .filter(({ sound }) => sound.startsWith(strip))
    .map(({ sound, when, offset, until }) => ({
      part: Number(sound.split("/")[2]),
      when,
      offset,
      until,
    }));
}

describe("playing", () => {
  it("joins the parts without a gap", async () => {
    player.play();
    await pass(11);
    const kick = soundsOf("New mix/Kick");
    expect(kick.map(({ part }) => part)).toEqual([0, 1, 2, 3]);
    kick.slice(1).forEach(({ when, offset }, index) => {
      expect(when - kick[index].when).toBeCloseTo(5);
      expect(kick[index].until).toBeGreaterThan(when);
      expect(offset).toBeCloseTo(0.1);
    });
    expect(player.position()).toBeCloseTo(11 - kick[0].when, 1);
  });

  it("repeats eight bars", async () => {
    player.toggleRepeat();
    player.play();
    await pass(18);
    const places = soundsOf("New mix/Kick").map(
      ({ part, offset }) => part * 5 + offset - 0.1,
    );
    [0, 5, 10, 15, 0].forEach((place, index) =>
      expect(places[index]).toBeCloseTo(place),
    );
    expect(player.position()).toBeCloseTo(2, 0);
  });

  it("plays both versions together, so that a switch keeps the place", async () => {
    player.play();
    await pass(1);
    const other = soundsOf("As it is/Kick");
    expect(other[0].when - other[0].offset).toBeCloseTo(
      soundsOf("New mix/Kick")[0].when - soundsOf("New mix/Kick")[0].offset,
    );
    const count = played.length;
    player.setVersion(0);
    await pass(0.2);
    expect(played).toHaveLength(count);
    expect(player.getState().version).toBe(0);
  });

  it("keeps the place in a pause and goes on from there", async () => {
    player.playFrom(12);
    await pass(2);
    player.pause();
    const at = player.position();
    await pass(5);
    expect(at).toBeCloseTo(14, 0);
    expect(player.position()).toBe(at);
    expect(player.getState().playing).toBe(false);
    player.toggle();
    await pass(1);
    expect(player.position()).toBeCloseTo(at + 1, 0);
  });

  it("stops at the end and is back at the start", async () => {
    player.playFrom(30);
    await pass(3);
    expect(player.getState()).toMatchObject({ playing: false, at: 0 });
  });

  it("moves the repeated bars to a place outside of them", () => {
    player.toggleRepeat();
    player.seek(18);
    expect(player.getState()).toMatchObject({
      at: 18,
      repeat: { from: 16, to: 32 },
    });
  });

  it("says so when a sound can't be read, and plays when asked again", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 500 }));
    player.play();
    await pass(1);
    expect(player.getState()).toMatchObject({ playing: false, failed: true });
    serve(mixerFile());
    player.play();
    await pass(1);
    expect(player.getState()).toMatchObject({ playing: true, failed: false });
  });

  it("reads a sound again after it arrived broken", async () => {
    const answer = serve(mixerFile());
    answer.mockResolvedValueOnce(new Response("", { status: 206 }));
    player.play();
    await pass(1);
    expect(player.getState()).toMatchObject({ playing: false, failed: true });
    player.play();
    await pass(1);
    expect(player.getState()).toMatchObject({ playing: true, failed: false });
  });

  it("opens new audio when play finds the old one asleep", async () => {
    const Awake = AudioContext;
    vi.stubGlobal(
      "AudioContext",
      class extends Awake {
        override resume(): Promise<void> {
          return new Promise(() => {});
        }
      },
    );
    player.play();
    await pass(4);
    expect(player.getState()).toMatchObject({ playing: false, failed: true });
    vi.stubGlobal("AudioContext", Awake);
    player.play();
    await pass(1);
    expect(player.getState()).toMatchObject({ playing: true, failed: false });
    expect(player.position()).toBeGreaterThan(0.5);
  });
});
