const SAME_MOMENT_SECONDS = 0.001;
const BARS_IN_PHRASE = 4;
export const BARS_TO_REPEAT = 8;

export interface Stretch {
  from: number;
  to: number;
}

export interface Piece {
  part: number;
  at: number;
  length: number;
}

export interface Timeline {
  seconds: number;
  partSeconds: number;
  repeat: Stretch | null;
}

export function pieceAt(at: number, timeline: Timeline): Piece | null {
  const { seconds, partSeconds, repeat } = timeline;
  if (at >= seconds - SAME_MOMENT_SECONDS) return null;
  const part = Math.floor((at + SAME_MOMENT_SECONDS) / partSeconds);
  const repeatEnd =
    repeat !== null && at < repeat.to - SAME_MOMENT_SECONDS
      ? repeat.to
      : seconds;
  const until = Math.min((part + 1) * partSeconds, repeatEnd, seconds);
  return { part, at, length: until - at };
}

export function pieceAfter(piece: Piece, timeline: Timeline): Piece | null {
  const { repeat } = timeline;
  const end = piece.at + piece.length;
  const repeats =
    repeat !== null && Math.abs(end - repeat.to) < SAME_MOMENT_SECONDS;
  return pieceAt(repeats ? repeat.from : end, timeline);
}

export function phraseAround(
  at: number,
  secondsPerBar: number,
  seconds: number,
): Stretch {
  const phrase = secondsPerBar * BARS_IN_PHRASE;
  const from = Math.floor((at + SAME_MOMENT_SECONDS) / phrase) * phrase;
  return { from, to: Math.min(from + BARS_TO_REPEAT * secondsPerBar, seconds) };
}

export function barAt(at: number, secondsPerBar: number): number {
  return Math.floor((at + SAME_MOMENT_SECONDS) / secondsPerBar) + 1;
}

export function clockText(at: number): string {
  const seconds = Math.floor(at);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
