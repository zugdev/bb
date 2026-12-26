import { expect, it } from "vitest";
import { TurnDetector } from "./turn-detector.js";

const STEP_MS = 50;

function feed(
  detector: TurnDetector,
  from: number,
  durationMs: number,
  level: (at: number) => number,
) {
  for (let at = from; at < from + durationMs; at += STEP_MS) {
    if (detector.push(level(at), at) === "done") return at;
  }
  return null;
}

const wobble = (level: number) => (at: number) =>
  level * (1 + 0.2 * Math.sin(at / 70));

it.each([
  { name: "a quiet room", noise: 0.0005, voice: 0.05 },
  { name: "a loud car", noise: 0.02, voice: 0.12 },
])("ends the turn after the pause in $name", ({ noise, voice }) => {
  const detector = new TurnDetector(1_500);
  expect(feed(detector, 0, 3_000, wobble(noise))).toBeNull();
  expect(feed(detector, 3_000, 2_000, wobble(voice))).toBeNull();
  const endedAt = feed(detector, 5_000, 4_000, wobble(noise));
  expect(endedAt).toBeGreaterThanOrEqual(6_400);
  expect(endedAt).toBeLessThan(7_200);
});

it("keeps the turn open across a pause for breath", () => {
  const detector = new TurnDetector(1_500);
  feed(detector, 0, 1_000, wobble(0.001));
  feed(detector, 1_000, 1_500, wobble(0.05));
  expect(feed(detector, 2_500, 1_000, wobble(0.001))).toBeNull();
  expect(feed(detector, 3_500, 1_000, wobble(0.05))).toBeNull();
});

it("doesn't take steady noise or a click for speech", () => {
  const detector = new TurnDetector(1_500);
  expect(feed(detector, 0, 20_000, wobble(0.03))).toBeNull();
  detector.push(0.4, 20_000);
  expect(feed(detector, 20_050, 5_000, wobble(0.03))).toBeNull();
});
