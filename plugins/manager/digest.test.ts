import { describe, expect, it } from "vitest";
import { digestOutput } from "./digest";

describe("digestOutput", () => {
  it("shows the last question near the end with the options after it", () => {
    const output = [
      "## Done",
      "Changed `queue.ts` and added tests.",
      "Should I **merge** the PR or wait for review?",
      "1. Merge now",
      "2. Wait",
    ].join("\n\n");
    expect(digestOutput(output).text).toBe(
      "Should I merge the PR or wait for review? · Merge now · Wait",
    );
  });

  it("falls back to the last paragraph and drops code blocks", () => {
    const output =
      "First.\n\nSee [the PR](https://x).\n\n```ts\nconst a = 1;\n```";
    expect(digestOutput(output).text).toBe("See the PR.");
  });

  it("keeps thread ids and skips a trailing sources list", () => {
    const output =
      "Started @thread:thr_abc to do it.\n\nSources: [a](https://a) [b](https://b)";
    expect(digestOutput(output).text).toBe("Started @thread:thr_abc to do it.");
  });

  it("clips long text", () => {
    const digest = digestOutput("word ".repeat(200)).text;
    expect(digest.length).toBe(280);
    expect(digest.endsWith("…")).toBe(true);
  });

  it("is empty without output", () => {
    expect(digestOutput(null)).toEqual({ text: "", asksQuestion: false });
  });
});
