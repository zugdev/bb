import { basename, dirname, join } from "node:path";

const BRANCH_PREFIX = "haven_br_";
const NAMEDATALEN = 63;
const MAX_NAME = NAMEDATALEN - BRANCH_PREFIX.length - "_test".length;
const HASHED_DB = /^haven_br_.+_[0-9a-f]{8}(_test)?$/;

export interface WorkDbs {
  work: string;
  test: string;
}

export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(text, "utf8")) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function slug(display: string, max: number): string {
  return [...display]
    .map((c) => (/^[A-Za-z0-9]$/.test(c) ? c.toLowerCase() : "_"))
    .slice(0, max)
    .join("");
}

export function treeDbs(
  worktree: string,
  main: string,
  canonical: (path: string) => string = (path) => path,
): WorkDbs {
  const name = basename(worktree).replace(/-check$/, "") || "tree";
  const owner = join(canonical(dirname(worktree)), name);
  const canonicalMain = canonical(main);
  const key =
    owner === canonicalMain || dirname(owner) === join(dirname(canonicalMain), ".trees")
      ? slug(name, MAX_NAME)
      : (() => {
          const hash = `_${fnv1a(owner).toString(16).padStart(8, "0")}`;
          return `${slug(name, MAX_NAME - hash.length)}${hash}`;
        })();
  return { work: `${BRANCH_PREFIX}${key}`, test: `${BRANCH_PREFIX}${key}_test` };
}

export function orphanHashedDbs(existing: readonly string[], keep: ReadonlySet<string>): string[] {
  return existing.filter((name) => HASHED_DB.test(name) && !keep.has(name));
}
