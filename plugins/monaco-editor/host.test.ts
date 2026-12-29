import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import { startHost } from "@get-bb/plugin/testing/host";
import { MonacoEditorHost } from "./contract.js";
import entry, { findTsServer, parseFrames } from "./host";

const hostFile = fileURLToPath(new URL("./host.ts", import.meta.url));

function frame(message: unknown): Buffer {
  const json = `${JSON.stringify(message)}\n`;
  return Buffer.from(
    `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`,
  );
}

it("parses tsserver frames split across chunks with multibyte text", () => {
  const first = frame({ type: "event", body: "naïve ✓" });
  const second = frame({ type: "response", request_seq: 1 });
  const joined = Buffer.concat([first, second]);
  const cut = first.length + 10;

  const head = parseFrames(joined.subarray(0, cut));
  expect(head.messages).toEqual([{ type: "event", body: "naïve ✓" }]);
  const tail = parseFrames(Buffer.concat([head.rest, joined.subarray(cut)]));
  expect(tail.messages).toEqual([{ type: "response", request_seq: 1 }]);
  expect(tail.rest.length).toBe(0);
});

it("finds the workspace tsserver even behind a typescript alias package", () => {
  expect(findTsServer(hostFile)).toMatch(/\/lib\/tsserver\.js$/);
});

const host = startHost(entry);
afterAll(() => host.stop());

it("resolves a definition in another file through tsserver", async () => {
  const content = readFileSync(hostFile, "utf8");
  const lines = content.split("\n");
  const line = lines.findIndex((text) =>
    text.includes("provides: [MonacoEditorHost]"),
  );
  const offset = lines[line]!.indexOf("MonacoEditorHost") + 1;

  const result = await host
    .service(MonacoEditorHost)
    .definition({ file: hostFile, content, line: line + 1, offset });

  expect(result.definitions).toEqual([
    expect.objectContaining({
      file: expect.stringMatching(/monaco-editor\/contract\.ts$/),
      start: expect.objectContaining({ line: expect.any(Number) }),
    }),
  ]);
  expect(host.retained).toBe(1);
}, 90_000);
