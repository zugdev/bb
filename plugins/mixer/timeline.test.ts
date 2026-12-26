import { describe, expect, it } from "vitest";
import {
  barAt,
  clockText,
  phraseAround,
  pieceAfter,
  pieceAt,
  type Timeline,
} from "./timeline";

const SECONDS_PER_BAR = (60 / 110) * 4;

function piecesFrom(at: number, timeline: Timeline, count: number) {
  const pieces = [];
  let piece = pieceAt(at, timeline);
  while (piece !== null && pieces.length < count) {
    pieces.push([piece.part, piece.at, piece.length]);
    piece = pieceAfter(piece, timeline);
  }
  return pieces;
}

describe("pieces of a song", () => {
  const song = { seconds: 12, partSeconds: 5, repeat: null };

  it("follow each other to the end", () => {
    expect(piecesFrom(3, song, 9)).toEqual([
      [0, 3, 2],
      [1, 5, 5],
      [2, 10, 2],
    ]);
  });

  it("go back to the start of the repeated bars", () => {
    const timeline = { ...song, repeat: { from: 4, to: 8 } };
    expect(piecesFrom(6, timeline, 4)).toEqual([
      [1, 6, 2],
      [0, 4, 1],
      [1, 5, 3],
      [0, 4, 1],
    ]);
  });

  it("play on after a place behind the repeated bars", () => {
    const timeline = { ...song, repeat: { from: 0, to: 4 } };
    expect(piecesFrom(9, timeline, 9)).toEqual([
      [1, 9, 1],
      [2, 10, 2],
    ]);
  });
});

describe("bars", () => {
  it("start where the bar does", () => {
    for (let bar = 1; bar <= 200; bar += 1) {
      expect(barAt((bar - 1) * SECONDS_PER_BAR, SECONDS_PER_BAR)).toBe(bar);
    }
  });

  it("repeat eight from the start of the phrase, up to the end", () => {
    const seconds = 122 * SECONDS_PER_BAR;
    const { from, to } = phraseAround(
      34 * SECONDS_PER_BAR,
      SECONDS_PER_BAR,
      seconds,
    );
    expect(barAt(from, SECONDS_PER_BAR)).toBe(33);
    expect(barAt(to, SECONDS_PER_BAR)).toBe(41);
    expect(phraseAround(seconds, SECONDS_PER_BAR, seconds).to).toBe(seconds);
  });
});

it("writes a place as minutes and seconds", () => {
  expect(clockText(69.99)).toBe("1:09");
  expect(clockText(0)).toBe("0:00");
});
