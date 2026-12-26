import { describe, expect, it } from "vitest";
import {
  AS_MIXED,
  dbNear,
  dbText,
  dbToPosition,
  DRUMS,
  fadersOf,
  gainsOf,
  levelsOf,
  levelsText,
  LOUDEST_DB,
  OFF_DB,
  positionToDb,
  type Faders,
} from "./levels";
import type { Version } from "./mixer-file";

const version: Version = {
  name: "New mix",
  seconds: 10,
  strips: [
    { insert: 20, name: "Kick", drums: true },
    { insert: 21, name: "Snare", drums: true },
    { insert: 6, name: "guitar", drums: false },
  ].map((strip) => ({ ...strip, decibels: new Float32Array(), parts: [] })),
};

describe("fader positions", () => {
  it.each([-40, -12.5, -3, 0, 2.5, 5.8])("shows %f dB where it is", (db) => {
    expect(positionToDb(dbToPosition(db))).toBeCloseTo(db, 1);
  });

  it("snaps to 0 dB and is off at the bottom", () => {
    expect(positionToDb(0.805)).toBe(0);
    expect(positionToDb(0)).toBe(OFF_DB);
    expect(dbToPosition(OFF_DB)).toBe(0);
    expect(dbText(OFF_DB)).toBe("Off");
  });

  it("stays within its travel", () => {
    expect(dbNear(40)).toBeLessThanOrEqual(LOUDEST_DB);
    expect(dbNear(-90)).toBe(OFF_DB);
    expect(positionToDb(1)).toBeLessThanOrEqual(LOUDEST_DB);
  });
});

describe("what is heard", () => {
  const solo = { ...AS_MIXED, soloed: true };
  const mute = { ...AS_MIXED, muted: true };

  it.each<[string, Faders, boolean, number[]]>([
    ["everything as mixed", {}, false, [1, 1, 1]],
    ["only the drums", {}, true, [1, 1, 0]],
    ["a soloed drum alone", { 21: solo }, false, [0, 1, 0]],
    ["the soloed drum group", { [DRUMS]: solo }, false, [1, 1, 0]],
    [
      "one drum of a soloed group",
      { [DRUMS]: solo, 20: solo },
      false,
      [1, 0, 0],
    ],
    ["a soloed guitar next to a drum", { 6: solo, 20: solo }, false, [1, 0, 1]],
    ["the drums when the guitar is soloed", { 6: solo }, true, [1, 1, 0]],
    ["no drums when the group is muted", { [DRUMS]: mute }, false, [0, 0, 1]],
    [
      "nothing of a muted solo",
      { 6: { ...solo, muted: true } },
      false,
      [0, 0, 0],
    ],
  ])("plays %s", (_name, faders, onlyDrums, gains) => {
    expect(gainsOf(version, faders, onlyDrums)).toEqual(gains);
  });

  it("adds the group's fader to the drum's own", () => {
    const faders = {
      [DRUMS]: { ...AS_MIXED, db: -6 },
      20: { ...AS_MIXED, db: -14 },
    };
    const [kick, snare, guitar] = gainsOf(version, faders, false);
    expect(20 * Math.log10(kick)).toBeCloseTo(-20);
    expect(20 * Math.log10(snare)).toBeCloseTo(-6);
    expect(guitar).toBe(1);
  });
});

it("keeps only what was changed, and reads it back", () => {
  const faders: Faders = {
    20: { ...AS_MIXED, db: 2 },
    21: AS_MIXED,
    6: { ...AS_MIXED, muted: true },
  };
  const levels = levelsOf([version], [faders]);
  expect(levelsText(levels[0].faders)).toBe("Kick +2.0 dB, guitar muted");
  expect(fadersOf([version], levels)).toEqual([
    { 20: faders[20], 6: faders[6] },
  ]);
  expect(levelsOf([version], [{}])).toEqual([]);
});
