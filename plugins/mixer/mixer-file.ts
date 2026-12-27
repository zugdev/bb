import { z } from "zod";

const FIRST_READ_BYTES = 256 * 1024;
const MOST_INDEX_BYTES = 8 * 1024 * 1024;
const INDEX_LENGTH_BYTES = 4;
const READ_TIMEOUTS_MS = [8_000, 30_000];
const LOUDEST_STEP = 255;
const MIXER_FILE_NAME = /^\w[\w.-]*\.mixer$/u;

const indexSchema = z.object({
  title: z.string(),
  tempo: z.number().positive(),
  beats_per_bar: z.number().positive(),
  part_seconds: z.number().positive(),
  margin_seconds: z.number().nonnegative(),
  levels_per_second: z.number().positive(),
  quietest: z.number().negative(),
  versions: z
    .array(
      z.object({
        name: z.string(),
        seconds: z.number().positive(),
        strips: z
          .array(
            z.object({
              insert: z.number().int(),
              name: z.string(),
              drums: z.boolean(),
              levels: z.string(),
              parts: z.array(
                z
                  .tuple([
                    z.number().int().nonnegative(),
                    z.number().int().positive(),
                  ])
                  .nullable(),
              ),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
  points: z.array(
    z.object({
      bar: z.number(),
      beat: z.number().nullish(),
      text: z.string(),
    }),
  ),
});

export type SoundRange = readonly [start: number, length: number];

export interface Strip {
  insert: number;
  name: string;
  drums: boolean;
  decibels: Float32Array;
  parts: readonly (SoundRange | null)[];
}

export interface Version {
  name: string;
  seconds: number;
  strips: readonly Strip[];
}

export interface Point {
  bar: number;
  seconds: number;
  text: string;
}

export interface Mix {
  url: string;
  title: string;
  seconds: number;
  secondsPerBar: number;
  partSeconds: number;
  marginSeconds: number;
  levelsPerSecond: number;
  soundsStart: number;
  versions: readonly Version[];
  points: readonly Point[];
}

export function isMixerFileName(file: string): boolean {
  return MIXER_FILE_NAME.test(file);
}

export function mixerFileUrl(threadId: string, file: string): string {
  return `/api/v1/threads/${encodeURIComponent(threadId)}/thread-storage/files/${encodeURIComponent(file)}`;
}

async function readBytesOnce(
  url: string,
  start: number,
  length: number,
  timeoutMs: number,
): Promise<ArrayBuffer> {
  const end = start + length;
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Range: `bytes=${start}-${end - 1}` },
  });
  if (!response.ok) {
    throw new Error(`Reading the mixer file failed with ${response.status}.`);
  }
  const bytes = await response.arrayBuffer();
  return response.status === 206 ? bytes : bytes.slice(start, end);
}

async function readBytes(
  url: string,
  start: number,
  length: number,
): Promise<ArrayBuffer> {
  let problem: unknown;
  for (const timeoutMs of READ_TIMEOUTS_MS) {
    try {
      return await readBytesOnce(url, start, length, timeoutMs);
    } catch (error) {
      problem = error;
    }
  }
  throw problem;
}

function decibelsOf(levels: string, quietest: number): Float32Array {
  return Float32Array.from(
    atob(levels),
    (step) => quietest * (1 - step.charCodeAt(0) / LOUDEST_STEP),
  );
}

export async function openMix(url: string): Promise<Mix> {
  const first = await readBytes(url, 0, FIRST_READ_BYTES);
  const length = new DataView(first).getUint32(0, true);
  if (length > MOST_INDEX_BYTES) throw new Error("This isn't a mixer file.");
  const soundsStart = INDEX_LENGTH_BYTES + length;
  const head =
    soundsStart <= first.byteLength
      ? first.slice(INDEX_LENGTH_BYTES, soundsStart)
      : await readBytes(url, INDEX_LENGTH_BYTES, length);
  const index = indexSchema.parse(JSON.parse(new TextDecoder().decode(head)));
  const secondsPerBeat = 60 / index.tempo;
  const secondsPerBar = secondsPerBeat * index.beats_per_bar;
  return {
    url,
    title: index.title,
    seconds: Math.max(...index.versions.map((version) => version.seconds)),
    secondsPerBar,
    partSeconds: index.part_seconds,
    marginSeconds: index.margin_seconds,
    levelsPerSecond: index.levels_per_second,
    soundsStart,
    versions: index.versions.map((version) => ({
      name: version.name,
      seconds: version.seconds,
      strips: version.strips.map(({ levels, ...strip }) => ({
        ...strip,
        decibels: decibelsOf(levels, index.quietest),
      })),
    })),
    points: index.points.map(({ bar, beat, text }) => ({
      bar,
      seconds: (bar - 1) * secondsPerBar + ((beat ?? 1) - 1) * secondsPerBeat,
      text,
    })),
  };
}

export async function readPart(
  mix: Mix,
  version: Version,
  part: number,
): Promise<(ArrayBuffer | null)[]> {
  const ranges = version.strips.map((strip) => strip.parts[part] ?? null);
  const sounding = ranges.filter((range) => range !== null);
  if (sounding.length === 0) return ranges.map(() => null);
  const start = Math.min(...sounding.map(([offset]) => offset));
  const end = Math.max(...sounding.map(([offset, length]) => offset + length));
  const bytes = await readBytes(
    mix.url,
    mix.soundsStart + start,
    end - start,
  );
  return ranges.map((range) =>
    range === null
      ? null
      : bytes.slice(range[0] - start, range[0] - start + range[1]),
  );
}
