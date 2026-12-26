import type { Strip, Version } from "./mixer-file";

export const DRUMS = "drums";
export const OFF_DB = -60;
export const LOUDEST_DB = 60 * Math.log10(1 / 0.8);

const UNITY_POSITION = 0.8;
const SNAP_TO_UNITY = 0.012;

export interface Fader {
  db: number;
  muted: boolean;
  soloed: boolean;
}

export type Faders = Readonly<Record<string, Fader>>;

export const AS_MIXED: Fader = { db: 0, muted: false, soloed: false };

export interface NamedFader extends Fader {
  key: string;
  name: string;
}

export interface VersionLevels {
  version: string;
  faders: NamedFader[];
}

export function faderAt(faders: Faders, key: string): Fader {
  return faders[key] ?? AS_MIXED;
}

export function keyOf(strip: Strip): string {
  return String(strip.insert);
}

export function isAsMixed({ db, muted, soloed }: Fader): boolean {
  return db === 0 && !muted && !soloed;
}

export function positionToDb(position: number): number {
  if (Math.abs(position - UNITY_POSITION) < SNAP_TO_UNITY) return 0;
  const db = 60 * Math.log10(Math.max(position, 1e-3) / UNITY_POSITION);
  return Math.max(OFF_DB, Math.round(db * 10) / 10);
}

export function dbToPosition(db: number): number {
  return db <= OFF_DB ? 0 : Math.min(1, UNITY_POSITION * 10 ** (db / 60));
}

export function dbNear(db: number): number {
  return Math.round(Math.min(Math.max(db, OFF_DB), LOUDEST_DB) * 10) / 10;
}

export function gainOfFader(db: number): number {
  return db <= OFF_DB ? 0 : 10 ** (db / 20);
}

export function dbText(db: number): string {
  if (db <= OFF_DB) return "Off";
  if (db === 0) return "0 dB";
  return `${db > 0 ? "+" : "−"}${Math.abs(db).toFixed(1)} dB`;
}

export function gainsOf(
  { strips }: Version,
  faders: Faders,
  onlyDrums: boolean,
): number[] {
  const group = faderAt(faders, DRUMS);
  const playing = strips.filter((strip) => strip.drums || !onlyDrums);
  const soloed = new Set(
    playing.filter((strip) => faderAt(faders, keyOf(strip)).soloed),
  );
  const drumSoloed = [...soloed].some((strip) => strip.drums);
  if (group.soloed && !drumSoloed) {
    for (const strip of playing) if (strip.drums) soloed.add(strip);
  }
  return strips.map((strip) => {
    const own = faderAt(faders, keyOf(strip));
    const silent =
      (onlyDrums && !strip.drums) ||
      own.muted ||
      (strip.drums && group.muted) ||
      (soloed.size > 0 && !soloed.has(strip));
    if (silent) return 0;
    return gainOfFader(own.db) * (strip.drums ? gainOfFader(group.db) : 1);
  });
}

export function changedFaders(version: Version, faders: Faders): NamedFader[] {
  const named = version.strips.map((strip) => ({
    key: keyOf(strip),
    name: strip.name,
  }));
  return [{ key: DRUMS, name: "Drums" }, ...named]
    .map((strip) => ({ ...strip, ...faderAt(faders, strip.key) }))
    .filter((fader) => !isAsMixed(fader));
}

export function levelsOf(
  versions: readonly Version[],
  faders: readonly Faders[],
): VersionLevels[] {
  return versions
    .map((version, index) => ({
      version: version.name,
      faders: changedFaders(version, faders[index]),
    }))
    .filter((levels) => levels.faders.length > 0);
}

export function fadersOf(
  versions: readonly Version[],
  levels: readonly VersionLevels[],
): Faders[] {
  return versions.map(({ name }) => {
    const saved = levels.find(({ version }) => version === name);
    return Object.fromEntries(
      (saved?.faders ?? []).map(({ key, db, muted, soloed }) => [
        key,
        { db, muted, soloed },
      ]),
    );
  });
}

export function levelsText(faders: readonly NamedFader[]): string {
  return faders
    .map(({ name, db, muted, soloed }) =>
      [
        name,
        db === 0 ? "" : dbText(db),
        muted ? "muted" : "",
        soloed ? "solo" : "",
      ]
        .filter((word) => word !== "")
        .join(" "),
    )
    .join(", ");
}
