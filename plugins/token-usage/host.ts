import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  type Stats,
} from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { z } from "zod";
import {
  tokenUsageHostContract,
  type Agent,
  type Cursor,
  type LogChunk,
} from "./contract.js";
import { parseClaudeLog, parseCodexLog } from "./parse.js";

const READ_BUDGET_BYTES = 64 * 1024 * 1024;
const NEWLINE = 0x0a;

const LOG_ROOTS = [
  { source: "claude", dir: join(homedir(), ".claude", "projects") },
  { source: "codex", dir: join(homedir(), ".codex", "sessions") },
  { source: "codex", dir: join(homedir(), ".codex", "archived_sessions") },
] as const;

interface LogFile {
  source: (typeof LOG_ROOTS)[number]["source"];
  path: string;
  stat: Stats;
}

const agentMeta = z.object({
  agentType: z.string(),
  description: z.string().nullish(),
});

function logFilesOldestFirst(): LogFile[] {
  return LOG_ROOTS.flatMap(({ source, dir }) => {
    let names: string[];
    try {
      names = readdirSync(dir, { recursive: true, encoding: "utf8" });
    } catch {
      return [];
    }
    return names
      .filter((name) => name.endsWith(".jsonl"))
      .flatMap((name) => {
        const path = join(dir, name);
        const stat = statSync(path, { throwIfNoEntry: false });
        return stat?.isFile() ? [{ source, path, stat }] : [];
      });
  }).sort((a, b) => a.stat.birthtimeMs - b.stat.birthtimeMs);
}

function readCompleteLines(
  path: string,
  start: number,
  size: number,
  budget: number,
): Buffer {
  const fd = openSync(path, "r");
  try {
    for (
      let length = Math.min(budget, size - start);
      ;
      length = Math.min(length * 2, size - start)
    ) {
      const buffer = Buffer.alloc(length);
      const read = buffer.subarray(0, readSync(fd, buffer, 0, length, start));
      const end = read.lastIndexOf(NEWLINE) + 1;
      if (end > 0 || length >= size - start) return read.subarray(0, end);
    }
  } finally {
    closeSync(fd);
  }
}

function claudeAgent(path: string): Agent[] {
  const id = /agent-([^/\\]+)\.jsonl$/u.exec(path)?.[1];
  if (id === undefined) return [];
  const fallback = path.includes(`${sep}workflows${sep}`)
    ? "workflow"
    : "subagent";
  try {
    const meta = agentMeta.parse(
      JSON.parse(readFileSync(path.replace(/\.jsonl$/u, ".meta.json"), "utf8")),
    );
    return [
      { id, type: meta.agentType, description: meta.description ?? null },
    ];
  } catch {
    return [{ id, type: fallback, description: null }];
  }
}

function readNew(cursors: readonly Cursor[]): {
  chunks: LogChunk[];
  more: boolean;
} {
  const byPath = new Map(cursors.map((cursor) => [cursor.path, cursor]));
  const chunks: LogChunk[] = [];
  let budget = READ_BUDGET_BYTES;
  for (const { source, path, stat } of logFilesOldestFirst()) {
    const known = byPath.get(path);
    const cursor =
      known?.ino === stat.ino &&
      known.birthMs === stat.birthtimeMs &&
      known.offset <= stat.size
        ? known
        : null;
    const start = cursor?.offset ?? 0;
    if (start >= stat.size) continue;
    if (budget <= 0) return { chunks, more: true };
    const lines = readCompleteLines(path, start, stat.size, budget);
    if (lines.length === 0) continue;
    const text = lines.toString("utf8");
    const parsed =
      source === "claude"
        ? parseClaudeLog(text)
        : parseCodexLog(text, cursor?.model ?? null);
    chunks.push({
      cursor: {
        path,
        ino: stat.ino,
        birthMs: stat.birthtimeMs,
        offset: start + lines.length,
        model: parsed.model,
      },
      responses: parsed.responses,
      sessions: parsed.sessions,
      titles: parsed.titles,
      agents:
        source === "claude" && cursor === null
          ? claudeAgent(path)
          : parsed.agents,
    });
    if (stat.size - start > budget) return { chunks, more: true };
    budget -= lines.length;
  }
  return { chunks, more: false };
}

export default experimental_defineHostEntry({
  contract: tokenUsageHostContract,
  handlers: { read: async ({ cursors }) => readNew(cursors) },
});
