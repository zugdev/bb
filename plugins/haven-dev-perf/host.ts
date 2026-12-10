import { mkdirSync, openSync, readSync, closeSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { execFile as execFileCallback } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { havenDevPerfHostContract, type Chunk, type Cursor } from "./contract.js";

const execFile = promisify(execFileCallback);
const READ_BUDGET_BYTES = 4 * 1024 * 1024;
const REPORT_DIR = join(homedir(), ".bb", "thread-storage", "haven-dev-perf");

function children(dir: string, suffix = ""): string[] {
  try {
    return readdirSync(dir).map((name) => join(dir, name, suffix));
  } catch {
    return [];
  }
}

function havenWorktrees(): string[] {
  const home = homedir();
  const main = join(home, "prog", "hav", "haven");
  return [
    main,
    ...children(join(home, "prog", "hav", ".trees")),
    ...children(join(main, ".claude", "worktrees")),
    ...children(join(home, ".bb", "plugins", "environment-git-worktree", "host-data", "worktrees"), "haven"),
  ];
}

function logFiles(worktree: string): string[] {
  return children(join(worktree, ".devlogs"))
    .map((path) => path.replace(/\/$/u, ""))
    .filter((path) => path.endsWith(".log"));
}

async function git(worktree: string, ...args: string[]): Promise<string> {
  try {
    return (await execFile("git", ["-C", worktree, ...args])).stdout.trim();
  } catch {
    return "unknown";
  }
}

function readRange(path: string, start: number, length: number): string {
  const buffer = Buffer.alloc(length);
  const fd = openSync(path, "r");
  try {
    const read = readSync(fd, buffer, 0, length, start);
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

async function readNew(cursors: readonly Cursor[]): Promise<{ chunks: Chunk[]; more: boolean }> {
  const byPath = new Map(cursors.map((cursor) => [cursor.path, cursor]));
  const chunks: Chunk[] = [];
  let budget = READ_BUDGET_BYTES;
  let more = false;
  for (const worktree of havenWorktrees()) {
    const files = logFiles(worktree);
    if (files.length === 0) continue;
    let gitInfo: { branch: string; head: string } | null = null;
    for (const path of files) {
      const stat = statSync(path, { throwIfNoEntry: false });
      if (!stat?.isFile()) continue;
      const cursor = byPath.get(path);
      const sameFile = cursor?.ino === stat.ino && cursor.birthMs === stat.birthtimeMs && stat.size >= cursor.offset;
      const start = sameFile ? cursor.offset : 0;
      if (start >= stat.size) continue;
      if (budget <= 0) {
        more = true;
        continue;
      }
      const length = Math.min(stat.size - start, budget);
      const raw = readRange(path, start, length);
      const complete = raw.slice(0, raw.lastIndexOf("\n") + 1);
      if (complete === "") continue;
      if (length < stat.size - start) more = true;
      budget -= length;
      gitInfo ??= {
        branch: await git(worktree, "rev-parse", "--abbrev-ref", "HEAD"),
        head: await git(worktree, "rev-parse", "--short", "HEAD"),
      };
      chunks.push({
        path,
        ino: stat.ino,
        birthMs: stat.birthtimeMs,
        worktree,
        ...gitInfo,
        mtimeMs: stat.mtimeMs,
        nextOffset: start + Buffer.byteLength(complete, "utf8"),
        text: complete,
      });
    }
  }
  return { chunks, more };
}

export default experimental_defineHostEntry({
  contract: havenDevPerfHostContract,
  handlers: {
    read: ({ cursors }) => readNew(cursors),
    async writeReport({ name, markdown }) {
      mkdirSync(REPORT_DIR, { recursive: true });
      const path = join(REPORT_DIR, name);
      writeFileSync(path, markdown);
      return { path };
    },
  },
});
