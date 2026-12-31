import { describe, expect, it } from "vitest";
import { pageFence, splitMessage } from "./other-server-message";

const THREAD = { server: "My work", threadId: "thr_1" };
const split = (...lines: string[]) => splitMessage(lines.join("\n"), THREAD);
const imageUrl = (path: string) =>
  `/api/v1/plugins/inbox/http/other-server-image?${new URLSearchParams({ ...THREAD, path })}`;

describe("messages of another server", () => {
  it("separates file previews and inline pages from the text", () => {
    expect(
      split(
        "Before",
        '::inline-vis{source="thread-storage" file="reports/a.html"} after',
        "```inline-vis",
        '::inline-vis{file="inside.html"}',
        "```",
        "End",
      ),
    ).toEqual([
      { kind: "markdown", text: "Before" },
      {
        kind: "preview",
        preview: { source: "thread-storage", file: "reports/a.html" },
      },
      { kind: "markdown", text: " after" },
      {
        kind: "page",
        text: '```inline-vis\n::inline-vis{file="inside.html"}\n```',
      },
      { kind: "markdown", text: "End" },
    ]);
  });

  it("leaves code and unusable directives as text", () => {
    const text = [
      "````md",
      "```",
      '::inline-vis{file="a.html"}',
      "![a](/tmp/a.png)",
      "````",
      '::inline-vis{height="80"}',
      "`![a](/tmp/a.png)`",
    ];
    expect(split(...text)).toEqual([
      { kind: "markdown", text: text.join("\n") },
    ]);
  });

  it("reads images on the other server's disk through the Inbox", () => {
    expect(
      split(
        "![a](/tmp/a%20b.png) and ![b](<C:/My files/b (1).png>)",
        "![c](https://example.com/c.png) ![d](//cdn.example/d.png) ![e](e.png)",
      ),
    ).toEqual([
      {
        kind: "markdown",
        text: [
          `![a](${imageUrl("/tmp/a b.png")}) and ![b](${imageUrl("C:/My files/b (1).png")})`,
          "![c](https://example.com/c.png) ![d](//cdn.example/d.png) ![e](e.png)",
        ].join("\n"),
      },
    ]);
  });

  it("fences a page that contains fences", () => {
    expect(pageFence("<pre>```</pre>")).toBe(
      "````inline-vis\n<pre>```</pre>\n````",
    );
  });
});
