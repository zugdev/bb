export const MIN_SPEECH_LEVEL = 0.004;
const START_ABOVE_NOISE = 3;
const KEEP_ABOVE_NOISE = 2;
const NOISE_WINDOW_MS = 5_000;
const MIN_SPEECH_MS = 200;
const SMOOTHING = 0.5;

export type TurnPhase = "quiet" | "speaking" | "done";

export class TurnDetector {
  private smoothed: number | null = null;
  private history: { at: number; level: number }[] = [];
  private loudSince: number | null = null;
  private lastLoudAt: number | null = null;
  private phase: TurnPhase = "quiet";

  constructor(private readonly pauseMs: number) {}

  push(level: number, at: number): TurnPhase {
    if (this.phase === "done" || level <= 0) return this.phase;
    this.smoothed =
      this.smoothed === null
        ? level
        : this.smoothed * SMOOTHING + level * (1 - SMOOTHING);
    this.history.push({ at, level: this.smoothed });
    while (this.history[0]!.at < at - NOISE_WINDOW_MS) this.history.shift();
    const noise = Math.min(...this.history.map((sample) => sample.level));

    if (this.phase === "quiet") {
      if (
        this.smoothed <= Math.max(MIN_SPEECH_LEVEL, noise * START_ABOVE_NOISE)
      ) {
        this.loudSince = null;
        return this.phase;
      }
      this.loudSince ??= at;
      this.lastLoudAt = at;
      if (at - this.loudSince >= MIN_SPEECH_MS) this.phase = "speaking";
      return this.phase;
    }

    if (
      this.smoothed > Math.max(MIN_SPEECH_LEVEL / 2, noise * KEEP_ABOVE_NOISE)
    ) {
      this.lastLoudAt = at;
    }
    if (at - (this.lastLoudAt ?? at) >= this.pauseMs) this.phase = "done";
    return this.phase;
  }

  quietFor(at: number): number {
    return at - (this.lastLoudAt ?? this.history[0]?.at ?? at);
  }
}
