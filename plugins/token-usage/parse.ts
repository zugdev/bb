import { z } from "zod";
import type {
  Agent,
  ModelResponse,
  Session,
  SessionTitle,
} from "./contract.js";

export interface ParsedLog {
  responses: ModelResponse[];
  sessions: Session[];
  agents: Agent[];
  titles: SessionTitle[];
  model: string | null;
}

const count = z.number().nonnegative().default(0);
const timestamp = z.string().transform((value) => Date.parse(value));

const claudeLine = z.object({
  type: z.literal("assistant"),
  timestamp,
  sessionId: z.string(),
  cwd: z.string(),
  agentId: z.string().optional(),
  message: z.object({
    id: z.string(),
    model: z.string(),
    usage: z.object({
      input_tokens: count,
      cache_read_input_tokens: count,
      cache_creation_input_tokens: count,
      cache_creation: z.object({ ephemeral_1h_input_tokens: count }).nullish(),
      output_tokens: count,
    }),
  }),
});

const claudeTitleLine = z
  .object({ aiTitle: z.string().min(1), sessionId: z.string() })
  .transform(({ aiTitle, sessionId }) => ({ sessionId, title: aiTitle }));

const codexLine = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session_meta"),
    payload: z.object({
      id: z.string(),
      session_id: z.string().optional(),
      cwd: z.string(),
      source: z.unknown(),
    }),
  }),
  z.object({
    type: z.literal("turn_context"),
    payload: z.object({ model: z.string() }),
  }),
  z.object({
    type: z.literal("token_usage_record"),
    timestamp,
    payload: z.object({
      thread_id: z.string(),
      session_id: z.string(),
      response_id: z.string(),
      usage: z.object({
        input_tokens: count,
        cached_input_tokens: count,
        cache_write_input_tokens: count,
        output_tokens: count,
      }),
    }),
  }),
]);

const codexSubagentSource = z.object({
  subagent: z.union([
    z
      .object({ other: z.string() })
      .transform(({ other }) => ({ type: other, description: null })),
    z
      .object({
        thread_spawn: z.object({
          agent_role: z.string().nullish(),
          agent_nickname: z.string().nullish(),
        }),
      })
      .transform(({ thread_spawn }) => ({
        type: thread_spawn.agent_role ?? "subagent",
        description: thread_spawn.agent_nickname ?? null,
      })),
  ]),
});

const CODEX_LINE_TYPES = [
  '"type":"session_meta"',
  '"type":"turn_context"',
  '"type":"token_usage_record"',
];
const CODEX_TYPE_SEARCH_LENGTH = 200;

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function parseClaudeLog(text: string): ParsedLog {
  const responses = new Map<string, ModelResponse>();
  const sessions = new Map<string, Session>();
  const titles = new Map<string, SessionTitle>();
  for (const line of text.split("\n")) {
    if (line.startsWith('{"type":"ai-title"')) {
      const title = claudeTitleLine.safeParse(parseJson(line));
      if (title.success) titles.set(title.data.sessionId, title.data);
      continue;
    }
    if (!line.includes('"type":"assistant"') || !line.includes('"usage"'))
      continue;
    const parsed = claudeLine.safeParse(parseJson(line));
    if (!parsed.success || parsed.data.message.model === "<synthetic>")
      continue;
    const { message, sessionId, cwd, agentId } = parsed.data;
    if (!sessions.has(sessionId))
      sessions.set(sessionId, { id: sessionId, cwd, provider: "claude-code" });
    if (responses.has(message.id)) continue;
    const cacheWrite1h =
      message.usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    responses.set(message.id, {
      id: message.id,
      sessionId,
      agentId: agentId ?? null,
      model: message.model.replace(/-\d{8}$/u, ""),
      ts: parsed.data.timestamp,
      input: message.usage.input_tokens,
      cacheRead: message.usage.cache_read_input_tokens,
      cacheWrite5m: message.usage.cache_creation_input_tokens - cacheWrite1h,
      cacheWrite1h,
      output: message.usage.output_tokens,
    });
  }
  return {
    responses: [...responses.values()],
    sessions: [...sessions.values()],
    agents: [],
    titles: [...titles.values()],
    model: null,
  };
}

export function parseCodexLog(
  text: string,
  startModel: string | null,
): ParsedLog {
  const result: ParsedLog = {
    responses: [],
    sessions: [],
    agents: [],
    titles: [],
    model: startModel,
  };
  for (const line of text.split("\n")) {
    const head = line.slice(0, CODEX_TYPE_SEARCH_LENGTH);
    if (!CODEX_LINE_TYPES.some((type) => head.includes(type))) continue;
    const parsed = codexLine.safeParse(parseJson(line));
    if (!parsed.success) continue;
    const entry = parsed.data;
    if (entry.type === "turn_context") {
      result.model = entry.payload.model;
    } else if (entry.type === "session_meta") {
      const { id, session_id: rootId = id, cwd, source } = entry.payload;
      result.sessions.push({ id: rootId, cwd, provider: "codex" });
      const subagent = codexSubagentSource.safeParse(source);
      if (subagent.success)
        result.agents.push({ id, ...subagent.data.subagent });
    } else {
      const {
        thread_id: threadId,
        session_id: sessionId,
        response_id: id,
        usage,
      } = entry.payload;
      result.responses.push({
        id,
        sessionId,
        agentId: threadId === sessionId ? null : threadId,
        model: result.model ?? "unknown",
        ts: entry.timestamp,
        input:
          usage.input_tokens -
          usage.cached_input_tokens -
          usage.cache_write_input_tokens,
        cacheRead: usage.cached_input_tokens,
        cacheWrite5m: usage.cache_write_input_tokens,
        cacheWrite1h: 0,
        output: usage.output_tokens,
      });
    }
  }
  return result;
}
