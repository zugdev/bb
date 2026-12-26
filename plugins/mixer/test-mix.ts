import { vi } from "vitest";

export const THREAD_ID = "thr_1";
export const FILE = "song.mixer";

const PART_SECONDS = 5;
const LEVELS_PER_SECOND = 20;

interface TestVersion {
  name: string;
  strips: readonly { insert: number; name: string; drums: boolean }[];
}

const DRUM_STRIPS = [
  { insert: 20, name: "Kick", drums: true },
  { insert: 21, name: "Snare", drums: true },
];
const GUITAR = { insert: 6, name: "guitar", drums: false };

export const TWO_VERSIONS: readonly TestVersion[] = [
  { name: "As it is", strips: [DRUM_STRIPS[0], GUITAR] },
  { name: "New mix", strips: [...DRUM_STRIPS, GUITAR] },
];

export function mixerFile({
  versions = TWO_VERSIONS,
  seconds = 32,
  points = [] as { bar: number; beat?: number; text: string }[],
} = {}): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const sounds: Uint8Array[] = [];
  let size = 0;
  const parts = Array.from(
    { length: Math.ceil(seconds / PART_SECONDS) },
    (_, part) => part,
  );
  const index = {
    title: "Test song",
    tempo: 120,
    beats_per_bar: 4,
    part_seconds: PART_SECONDS,
    margin_seconds: 0.1,
    levels_per_second: LEVELS_PER_SECOND,
    quietest: -72,
    versions: versions.map(({ name, strips }) => ({
      name,
      seconds,
      strips: strips.map((strip) => ({
        ...strip,
        levels: btoa(
          String.fromCharCode(200).repeat(seconds * LEVELS_PER_SECOND),
        ),
        parts: parts.map((part) => {
          const sound = encoder.encode(`${name}/${strip.name}/${part}`);
          sounds.push(sound);
          size += sound.length;
          return [size - sound.length, sound.length];
        }),
      })),
    })),
    points,
  };
  const head = encoder.encode(JSON.stringify(index));
  const file = new Uint8Array(4 + head.length + size);
  new DataView(file.buffer).setUint32(0, head.length, true);
  let at = 4;
  for (const bytes of [head, ...sounds]) {
    file.set(bytes, at);
    at += bytes.length;
  }
  return file;
}

export function serve(file: Uint8Array<ArrayBuffer>) {
  const answer = vi.fn(async (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range") ?? "";
    const [from, to] = range.replace("bytes=", "").split("-").map(Number);
    return new Response(file.slice(from, to + 1), { status: 206 });
  });
  vi.stubGlobal("fetch", answer);
  return answer;
}
