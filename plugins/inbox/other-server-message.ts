import { normalizeAbsoluteFilePath } from "@bb/shared-ui/lib/absolute-file-path";
import { otherServerImageUrl, type RemoteThread } from "./other-server-route";
import type { OtherServerPreviewFile } from "./other-servers-contract";

export type MessagePart =
  | { kind: "markdown"; text: string }
  | { kind: "page"; text: string }
  | { kind: "preview"; preview: OtherServerPreviewFile };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w-]*)/;
const PREVIEW_DIRECTIVE = /^ {0,3}::inline-vis\{([^}]*)\}(.*)$/;
const CODE_OR_IMAGE =
  /(`+)(?:(?!\1).)+\1|(!\[[^\]]*\]\()(<[^<>]+>|(?:[^()\s]|\([^()\s]*\))+)/g;

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function withRemoteImages(line: string, thread: RemoteThread): string {
  return line.replace(
    CODE_OR_IMAGE,
    (match, _ticks, opening?: string, destination?: string) => {
      if (opening === undefined || destination === undefined) return match;
      const path = decodePath(destination.replace(/^<|>$/g, ""));
      return path.startsWith("//") ||
        normalizeAbsoluteFilePath({ path }) === null
        ? match
        : opening + otherServerImageUrl(thread, path);
    },
  );
}

function parsePreviewFile(attributes: string): OtherServerPreviewFile | null {
  const values = new Map(
    [...attributes.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(
      ([, name, double, single]) => [name, (double ?? single ?? "").trim()],
    ),
  );
  const file = values.get("file");
  const source = values.get("source") ?? "workspace";
  return file && (source === "workspace" || source === "thread-storage")
    ? { file, source }
    : null;
}

export function splitMessage(
  text: string,
  thread: RemoteThread,
): MessagePart[] {
  const parts: MessagePart[] = [];
  let lines: string[] = [];
  let fence: { marker: string; isPage: boolean } | null = null;
  const flush = (kind: "markdown" | "page") => {
    const content = lines.join("\n");
    if (content.trim() !== "") parts.push({ kind, text: content });
    lines = [];
  };
  for (const line of text.split("\n")) {
    if (fence !== null) {
      lines.push(line);
      const closing = line.trim();
      if (
        closing.startsWith(fence.marker) &&
        closing.replaceAll(fence.marker.charAt(0), "") === ""
      ) {
        if (fence.isPage) flush("page");
        fence = null;
      }
      continue;
    }
    const [, marker, language] = FENCE.exec(line) ?? [];
    if (marker !== undefined) {
      fence = { marker, isPage: language === "inline-vis" };
      if (fence.isPage) flush("markdown");
      lines.push(line);
      continue;
    }
    const [, attributes = "", rest = ""] = PREVIEW_DIRECTIVE.exec(line) ?? [];
    const preview = parsePreviewFile(attributes);
    if (preview === null) {
      lines.push(withRemoteImages(line, thread));
      continue;
    }
    flush("markdown");
    parts.push({ kind: "preview", preview });
    lines.push(withRemoteImages(rest, thread));
  }
  flush("markdown");
  return parts;
}

export function pageFence(html: string): string {
  const longestRun = Math.max(
    2,
    ...[...html.matchAll(/`+/g)].map(([ticks]) => ticks.length),
  );
  const marker = "`".repeat(longestRun + 1);
  return `${marker}inline-vis\n${html}\n${marker}`;
}
