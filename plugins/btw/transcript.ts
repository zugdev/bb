export const BTW_PREFIX = /^\/btw(?:\s+|$)/u;
export const MAX_TRANSCRIPT_CHARS = 150_000;

export const SYSTEM_PROMPT =
  "The user is working with a coding agent in the conversation below and has a quick side question. Answer it directly and concisely from the conversation and your own knowledge. You have no tools and cannot act. Your answer is shown once and never added to the conversation.";

export interface TimelineRowLike {
  kind: string;
  role?: string;
  text?: string;
  children?: readonly TimelineRowLike[] | null;
}

export function parseBtw(text: string): string | null {
  const trimmed = text.trim();
  if (!BTW_PREFIX.test(trimmed)) return null;
  return trimmed.replace(BTW_PREFIX, "").trim();
}

function conversationLines(rows: readonly TimelineRowLike[]): string[] {
  return rows.flatMap((row) => {
    if (row.kind === "conversation" && row.text !== undefined && row.text.trim() !== "") {
      const speaker = row.role === "user" ? "User" : "Agent";
      return [`${speaker}: ${row.text.trim()}`];
    }
    return row.children == null ? [] : conversationLines(row.children);
  });
}

export function buildPrompt(rows: readonly TimelineRowLike[], question: string): string {
  let transcript = conversationLines(rows).join("\n\n");
  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    transcript = `[earlier messages omitted]\n\n${transcript.slice(-MAX_TRANSCRIPT_CHARS)}`;
  }
  return `<conversation>\n${transcript === "" ? "(empty)" : transcript}\n</conversation>\n\nSide question: ${question}`;
}
