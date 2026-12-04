import { describe, expect, it } from "vitest";
import { buildPrompt, MAX_TRANSCRIPT_CHARS, parseBtw } from "./transcript.js";

describe("parseBtw", () => {
  it("extracts the question after /btw", () => {
    expect(parseBtw("  /btw what is X?\n")).toBe("what is X?");
    expect(parseBtw("/btw")).toBe("");
  });

  it("ignores other messages", () => {
    expect(parseBtw("/btwx hi")).toBeNull();
    expect(parseBtw("hey /btw hi")).toBeNull();
  });
});

describe("buildPrompt", () => {
  it("flattens nested turns into speaker lines and puts the question last", () => {
    const prompt = buildPrompt(
      [
        { kind: "conversation", role: "user", text: "fix the bug" },
        {
          kind: "turn",
          children: [
            { kind: "tool-call" },
            { kind: "conversation", role: "assistant", text: "fixed in a.ts" },
          ],
        },
      ],
      "which file?",
    );
    expect(prompt).toBe(
      "<conversation>\nUser: fix the bug\n\nAgent: fixed in a.ts\n</conversation>\n\nSide question: which file?",
    );
  });

  it("keeps the newest messages when the transcript is too long", () => {
    const prompt = buildPrompt(
      [
        { kind: "conversation", role: "user", text: "oldest" },
        { kind: "conversation", role: "assistant", text: "x".repeat(MAX_TRANSCRIPT_CHARS) },
        { kind: "conversation", role: "user", text: "newest" },
      ],
      "q",
    );
    expect(prompt).toContain("[earlier messages omitted]");
    expect(prompt).not.toContain("oldest");
    expect(prompt).toContain("User: newest");
  });
});
