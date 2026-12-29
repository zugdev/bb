import { describe, expect, it } from "vitest";
import {
  createProject,
  createThread,
  getOwnerUserId,
  getThread,
  noopNotifier,
  upsertHost,
} from "@bb/db";
import { createMigratedConnection } from "@bb/db/testing";
import type { MessageSent } from "@get-bb/plugin-sdk/internal/graph-types";
import { recordMessageSent } from "../../../src/services/threads/message-sent.js";
import { textInput } from "../../helpers/prompt-input.js";

function setup() {
  const db = createMigratedConnection();
  const host = upsertHost(db, noopNotifier, { name: "test-host" });
  const { project } = createProject(db, noopNotifier, {
    name: "Project",
    source: { type: "local_path", hostId: host.id, path: "/tmp/project" },
  });
  const thread = createThread(db, noopNotifier, {
    createdByUserId: getOwnerUserId(db),
    projectId: project.id,
    providerId: "codex",
  });
  const send = (message: Partial<MessageSent>) =>
    recordMessageSent(db, {
      threadId: thread.id,
      projectId: project.id,
      parentThreadId: null,
      sequence: 1,
      opening: false,
      initiator: "user",
      input: textInput("Follow-up"),
      hostId: host.id,
      ...message,
    });
  const lastUserMessageAt = () =>
    getThread(db, thread.id)?.lastUserMessageAt ?? null;
  return { send, lastUserMessageAt };
}

describe("recordMessageSent", () => {
  it.each<[string, Partial<MessageSent>]>([
    ["an agent's message", { initiator: "agent" }],
    [
      "the opening message of a child thread",
      { opening: true, parentThreadId: "thr_parent" },
    ],
    [
      "a message only the agent sees",
      {
        input: [
          {
            type: "text",
            text: "Hidden",
            mentions: [],
            visibility: "agent-only",
          },
        ],
      },
    ],
  ])("does not stamp the thread for %s", (_label, message) => {
    const { send, lastUserMessageAt } = setup();
    send(message);
    expect(lastUserMessageAt()).toBeNull();
  });

  it("stamps the thread when the user sends a message", () => {
    const { send, lastUserMessageAt } = setup();
    const before = Date.now();
    send({});
    expect(lastUserMessageAt()).toBeGreaterThanOrEqual(before);
  });
});
