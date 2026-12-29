import { stampThreadLastUserMessage, type DbQueryConnection } from "@bb/db";
import type { MessageSent } from "@get-bb/plugin-sdk/internal/graph-types";
import { emitThreadWrite } from "../plugins/plugin-thread-writes.js";

function isUserMessage(message: MessageSent): boolean {
  return (
    message.initiator === "user" &&
    !(message.opening && message.parentThreadId !== null) &&
    message.input.some((item) => item.visibility !== "agent-only")
  );
}

export function recordMessageSent(
  db: DbQueryConnection,
  message: MessageSent,
): void {
  if (isUserMessage(message)) {
    stampThreadLastUserMessage(db, {
      threadId: message.threadId,
      sentAt: Date.now(),
    });
  }
  emitThreadWrite(db, "messageSent", () => message);
}
