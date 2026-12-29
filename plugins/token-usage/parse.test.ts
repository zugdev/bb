import { expect, it } from "vitest";
import { parseClaudeLog, parseCodexLog } from "./parse.js";

const lines = (...entries: unknown[]) =>
  entries.map((entry) => JSON.stringify(entry)).join("\n");

function claudeEntry(id: string, overrides: object = {}) {
  return {
    type: "assistant",
    timestamp: "2026-12-01T10:00:00.000Z",
    sessionId: "session-1",
    cwd: "/Users/me/prog/app",
    message: {
      id,
      model: "claude-haiku-4-5-20251001",
      usage: {
        input_tokens: 3,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 50,
        cache_creation: {
          ephemeral_1h_input_tokens: 20,
          ephemeral_5m_input_tokens: 30,
        },
        output_tokens: 7,
      },
    },
    ...overrides,
  };
}

it("counts a Claude response once however many content blocks it was logged as", () => {
  const { responses, sessions } = parseClaudeLog(
    `${lines(claudeEntry("msg-1"), claudeEntry("msg-1"), claudeEntry("msg-2", { agentId: "abc" }))}\n{"type":"assistant","usage" broken`,
  );
  expect(sessions).toEqual([
    { id: "session-1", cwd: "/Users/me/prog/app", provider: "claude-code" },
  ]);
  expect(responses).toEqual([
    {
      id: "msg-1",
      sessionId: "session-1",
      agentId: null,
      model: "claude-haiku-4-5",
      ts: Date.parse("2026-12-01T10:00:00.000Z"),
      input: 3,
      cacheRead: 100,
      cacheWrite5m: 30,
      cacheWrite1h: 20,
      output: 7,
    },
    expect.objectContaining({ id: "msg-2", agentId: "abc" }),
  ]);
});

it("takes cached tokens out of Codex input and keeps the model across reads", () => {
  const usage = {
    input_tokens: 1000,
    cached_input_tokens: 700,
    cache_write_input_tokens: 100,
    output_tokens: 40,
    reasoning_output_tokens: 10,
  };
  const record = (responseId: string, threadId: string) => ({
    timestamp: "2026-12-01T10:00:00.000Z",
    type: "token_usage_record",
    payload: {
      thread_id: threadId,
      session_id: "root",
      response_id: responseId,
      usage,
    },
  });
  const first = parseCodexLog(
    lines(
      {
        type: "session_meta",
        payload: {
          id: "child",
          session_id: "root",
          cwd: "/Users/me/prog/app",
          source: { subagent: { other: "guardian" } },
        },
      },
      { type: "turn_context", payload: { model: "gpt-6.1-sol" } },
      record("resp-1", "child"),
    ),
    null,
  );
  expect(first).toMatchObject({
    model: "gpt-6.1-sol",
    sessions: [{ id: "root", cwd: "/Users/me/prog/app", provider: "codex" }],
    agents: [{ id: "child", type: "guardian", description: null }],
    responses: [
      {
        agentId: "child",
        model: "gpt-6.1-sol",
        input: 200,
        cacheRead: 700,
        cacheWrite5m: 100,
        output: 40,
      },
    ],
  });
  expect(
    parseCodexLog(lines(record("resp-2", "root")), first.model).responses,
  ).toMatchObject([{ agentId: null, model: "gpt-6.1-sol" }]);
});

it("keeps the last title Claude gave a session", () => {
  const title = (aiTitle: string) => ({
    type: "ai-title",
    aiTitle,
    sessionId: "session-1",
  });
  expect(parseClaudeLog(lines(title("First"), title("Second"))).titles).toEqual(
    [{ sessionId: "session-1", title: "Second" }],
  );
});
