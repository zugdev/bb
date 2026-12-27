import { faderAt, gainsOf, type Fader, type Faders } from "./levels";
import { readPart, type Mix } from "./mixer-file";
import {
  phraseAround,
  pieceAfter,
  pieceAt,
  type Piece,
  type Stretch,
  type Timeline,
} from "./timeline";

const FADE_SECONDS = 0.01;
const LEAD_SECONDS = 0.05;
const SMOOTHING_SECONDS = 0.012;
const SHORTEST_WAIT_MS = 15;
const LONGEST_WAIT_MS = 250;
const CLOSE_AFTER_MS = 100;
const WAKE_TIMEOUT_MS = 3_000;
const MOST_KEPT_PARTS = 24;
const LIMITER = {
  threshold: -1,
  knee: 0,
  ratio: 20,
  attack: 0.002,
  release: 0.1,
};
const LIMITER_MAKEUP_DB = 0.57;

type Sounds = readonly (ArrayBuffer | null)[];
type Buffers = readonly (AudioBuffer | null)[];

interface Graph {
  context: AudioContext;
  versions: readonly { gain: GainNode; strips: readonly GainNode[] }[];
}

interface PlayedPiece extends Piece {
  when: number;
  versions: Set<number>;
}

interface Sounding {
  source: AudioBufferSourceNode;
  fade: GainNode;
}

export interface PlayerState {
  playing: boolean;
  waiting: boolean;
  failed: boolean;
  version: number;
  onlyDrums: boolean;
  repeat: Stretch | null;
  at: number;
  faders: readonly Faders[];
}

let openedContext: AudioContext | null = null;
let nowPlaying: Player | null = null;

function openContext(): AudioContext {
  if (openedContext === null) {
    const { audioSession } = navigator as Navigator & {
      audioSession?: { type: string };
    };
    if (audioSession !== undefined) audioSession.type = "playback";
    const context = new AudioContext();
    context.addEventListener("statechange", () => {
      if (context.state !== "interrupted" || context !== openedContext) return;
      nowPlaying?.pause();
      closeContext();
    });
    openedContext = context;
  }
  return openedContext;
}

function closeContext(): void {
  void openedContext?.close();
  openedContext = null;
}

function closeWhenIdle(): void {
  setTimeout(() => {
    if (nowPlaying === null) closeContext();
  }, CLOSE_AFTER_MS);
}

async function wake(context: AudioContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("The browser's audio didn't start.")),
      WAKE_TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([context.resume(), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

function openGraph(context: AudioContext, mix: Mix): Graph {
  const limiter = new DynamicsCompressorNode(context, LIMITER);
  const trim = new GainNode(context, { gain: 10 ** (-LIMITER_MAKEUP_DB / 20) });
  limiter.connect(trim).connect(context.destination);
  return {
    context,
    versions: mix.versions.map((version) => {
      const gain = new GainNode(context, { gain: 0 });
      gain.connect(limiter);
      const strips = version.strips.map(() => {
        const strip = new GainNode(context, { gain: 0 });
        strip.connect(gain);
        return strip;
      });
      return { gain, strips };
    }),
  };
}

export class Player {
  readonly mix: Mix;
  readonly #listeners = new Set<() => void>();
  readonly #sounds = new Map<number, Promise<Sounds>>();
  readonly #buffers = new Map<number, Promise<Buffers>>();
  readonly #sounding = new Set<Sounding>();
  #state: PlayerState;
  #graph: Graph | null = null;
  #played: PlayedPiece[] = [];
  #run = 0;

  constructor(mix: Mix, faders: readonly Faders[]) {
    this.mix = mix;
    this.#state = {
      playing: false,
      waiting: false,
      failed: false,
      version: mix.versions.length - 1,
      onlyDrums: false,
      repeat: null,
      at: 0,
      faders,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getState = (): PlayerState => this.#state;

  position(): number {
    if (this.#graph === null || !this.#state.playing) return this.#state.at;
    const { context } = this.#graph;
    return this.#positionAt(context.currentTime - (context.outputLatency || 0));
  }

  play(from = this.#state.at): void {
    if (nowPlaying !== this) {
      const other = nowPlaying;
      nowPlaying = this;
      other?.release();
    }
    const context = openContext();
    if (this.#graph?.context !== context) {
      this.#graph = openGraph(context, this.mix);
    }
    void this.#follow(this.#graph, from, context.currentTime + LEAD_SECONDS);
  }

  playFrom(at: number): void {
    this.seek(at);
    if (!this.#state.playing) this.play();
  }

  pause(): void {
    if (this.#state.playing) this.#stop(this.position());
  }

  toggle(): void {
    if (this.#state.playing) this.pause();
    else this.play();
  }

  seek(at: number): void {
    const { playing, repeat } = this.#state;
    const target = Math.min(Math.max(at, 0), this.mix.seconds);
    if (repeat !== null && (target < repeat.from || target >= repeat.to)) {
      this.#set({ repeat: this.#phraseAround(target) });
    }
    if (playing) this.play(target);
    else this.#set({ at: target });
  }

  toggleRepeat(): void {
    const repeat =
      this.#state.repeat === null ? this.#phraseAround(this.position()) : null;
    this.#set({ repeat });
    this.#continue();
  }

  setVersion(version: number): void {
    this.#set({ version });
    this.#applyGains();
    const piece = this.#played.at(-1);
    if (piece !== undefined && !piece.versions.has(version)) this.#continue();
  }

  setOnlyDrums(onlyDrums: boolean): void {
    this.#set({ onlyDrums });
    this.#applyGains();
  }

  setFader(key: string, change: Partial<Fader>): void {
    const { version, faders } = this.#state;
    const own = faders[version];
    this.#replaceFaders(version, {
      ...own,
      [key]: { ...faderAt(own, key), ...change },
    });
  }

  backToTheMix(): void {
    this.#replaceFaders(this.#state.version, {});
  }

  release(): void {
    this.pause();
    this.#buffers.clear();
    this.#sounds.clear();
  }

  #replaceFaders(version: number, faders: Faders): void {
    this.#set({
      faders: this.#state.faders.map((kept, index) =>
        index === version ? faders : kept,
      ),
    });
    this.#applyGains();
  }

  #set(change: Partial<PlayerState>): void {
    const next = { ...this.#state, ...change };
    const keys = Object.keys(change) as (keyof PlayerState)[];
    if (keys.every((key) => next[key] === this.#state[key])) return;
    this.#state = next;
    for (const listener of this.#listeners) listener();
  }

  #phraseAround(at: number): Stretch {
    return phraseAround(at, this.mix.secondsPerBar, this.mix.seconds);
  }

  #timeline(): Timeline {
    const { seconds, partSeconds } = this.mix;
    return { seconds, partSeconds, repeat: this.#state.repeat };
  }

  #positionAt(time: number): number {
    const piece = this.#played.findLast(({ when }) => when <= time);
    if (piece === undefined) return this.#state.at;
    return piece.at + Math.min(time - piece.when, piece.length);
  }

  #continue(): void {
    if (this.#graph === null || !this.#state.playing) return;
    const when = this.#graph.context.currentTime + LEAD_SECONDS;
    void this.#follow(this.#graph, this.#positionAt(when), when);
  }

  async #follow(graph: Graph, from: number, begin: number): Promise<void> {
    const run = ++this.#run;
    const { context } = graph;
    this.#hush(begin);
    this.#set({ playing: true, failed: false, at: from });
    this.#applyGains();
    try {
      await wake(context);
      let when = begin;
      let piece = pieceAt(from, this.#timeline());
      while (piece !== null) {
        await this.#untilLoaded(piece.part, when, run);
        if (run !== this.#run) return;
        const played = {
          ...piece,
          when:
            when > context.currentTime
              ? when
              : context.currentTime + LEAD_SECONDS,
          versions: new Set<number>(),
        };
        this.#played = [...this.#played.slice(-2), played];
        const next = pieceAfter(piece, this.#timeline());
        void this.#prepare(graph, played, next, run);
        when = played.when + played.length;
        if (!(await this.#reach(context, played.when, run))) return;
        piece = next;
      }
      if (await this.#reach(context, when, run)) this.#stop(0);
    } catch {
      if (run !== this.#run) return;
      this.#stop(this.position());
      this.#set({ failed: true });
    }
  }

  async #prepare(
    graph: Graph,
    played: PlayedPiece,
    next: Piece | null,
    run: number,
  ): Promise<void> {
    const count = this.mix.versions.length;
    for (const key of this.#buffers.keys()) {
      const part = Math.floor(key / count);
      if (part !== played.part && part !== next?.part)
        this.#buffers.delete(key);
    }
    const first = this.#state.version;
    for (let turn = 0; turn < count; turn += 1) {
      const version = (first + turn) % count;
      try {
        const buffers = await this.#load(graph.context, version, played.part);
        if (run !== this.#run) return;
        this.#sound(graph, played, version, buffers);
        if (next !== null) await this.#load(graph.context, version, next.part);
      } catch {
        continue;
      }
      if (run !== this.#run) return;
    }
  }

  #sound(
    { context, versions }: Graph,
    played: PlayedPiece,
    version: number,
    buffers: Buffers,
  ): void {
    const end = played.when + played.length;
    const begin =
      played.when > context.currentTime
        ? played.when
        : context.currentTime + LEAD_SECONDS;
    played.versions.add(version);
    if (begin >= end) return;
    const offset =
      this.mix.marginSeconds +
      (played.at - played.part * this.mix.partSeconds) +
      (begin - played.when);
    buffers.forEach((buffer, strip) => {
      if (buffer === null) return;
      const fade = new GainNode(context, { gain: 0 });
      fade.gain.setValueAtTime(0, begin);
      fade.gain.linearRampToValueAtTime(1, Math.min(begin + FADE_SECONDS, end));
      fade.gain.setValueAtTime(1, end);
      fade.gain.linearRampToValueAtTime(0, end + FADE_SECONDS);
      const source = new AudioBufferSourceNode(context, { buffer });
      source.connect(fade).connect(versions[version].strips[strip]);
      source.start(begin, offset);
      source.stop(end + FADE_SECONDS);
      const sounding = { source, fade };
      this.#sounding.add(sounding);
      source.addEventListener("ended", () => {
        fade.disconnect();
        this.#sounding.delete(sounding);
      });
    });
  }

  #hush(when: number): void {
    for (const { source, fade } of this.#sounding) {
      const { value } = fade.gain;
      fade.gain.cancelScheduledValues(0);
      fade.gain.setValueAtTime(value, when);
      fade.gain.linearRampToValueAtTime(0, when + FADE_SECONDS);
      source.stop(when + FADE_SECONDS);
    }
    this.#sounding.clear();
    this.#played = [];
  }

  #stop(at: number): void {
    this.#run += 1;
    if (this.#graph !== null) this.#hush(this.#graph.context.currentTime);
    this.#set({ playing: false, waiting: false, at });
    if (nowPlaying !== this) return;
    nowPlaying = null;
    closeWhenIdle();
  }

  #applyGains(): void {
    if (this.#graph === null) return;
    const { context, versions } = this.#graph;
    const { version, faders, onlyDrums } = this.#state;
    const now = context.currentTime;
    versions.forEach(({ gain, strips }, index) => {
      gain.gain.setTargetAtTime(
        index === version ? 1 : 0,
        now,
        SMOOTHING_SECONDS,
      );
      const gains = gainsOf(this.mix.versions[index], faders[index], onlyDrums);
      strips.forEach((strip, place) => {
        strip.gain.setTargetAtTime(gains[place], now, SMOOTHING_SECONDS);
      });
    });
  }

  async #untilLoaded(part: number, when: number, run: number): Promise<void> {
    const { context } = this.#graph!;
    let loaded = false;
    void this.#reach(context, when, run).then((reached) => {
      if (reached && !loaded) this.#set({ waiting: true });
    });
    let version: number;
    do {
      version = this.#state.version;
      await this.#load(context, version, part);
    } while (version !== this.#state.version);
    loaded = true;
    if (run === this.#run) this.#set({ waiting: false });
  }

  async #reach(
    context: AudioContext,
    time: number,
    run: number,
  ): Promise<boolean> {
    while (run === this.#run) {
      const left = (time - context.currentTime) * 1000;
      if (left <= 0) return true;
      const wait = Math.min(Math.max(left, SHORTEST_WAIT_MS), LONGEST_WAIT_MS);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return false;
  }

  #load(
    context: AudioContext,
    version: number,
    part: number,
  ): Promise<Buffers> {
    const key = part * this.mix.versions.length + version;
    const kept = this.#buffers.get(key);
    if (kept !== undefined) return kept;
    const loading = this.#read(key, version, part).then((sounds) =>
      Promise.all(
        sounds.map(async (sound) =>
          sound === null ? null : context.decodeAudioData(sound.slice(0)),
        ),
      ),
    );
    loading.catch(() => {
      this.#buffers.delete(key);
      this.#sounds.delete(key);
    });
    this.#buffers.set(key, loading);
    return loading;
  }

  #read(key: number, version: number, part: number): Promise<Sounds> {
    const kept = this.#sounds.get(key);
    if (kept !== undefined) return kept;
    const reading = readPart(this.mix, this.mix.versions[version], part);
    reading.catch(() => this.#sounds.delete(key));
    this.#sounds.set(key, reading);
    dropOldest(this.#sounds, MOST_KEPT_PARTS);
    return reading;
  }
}

export function dropOldest(kept: Map<unknown, unknown>, most: number): void {
  for (const key of kept.keys()) {
    if (kept.size <= most) return;
    kept.delete(key);
  }
}
