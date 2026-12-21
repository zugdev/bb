import { escapeHtmlText } from "@bb/text-utils";

const LINE_ENDING_IN_GITHUB_URL =
  /^(?<message>.*\S)\s+(?<url>https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/(?<number>\d+))\s*$/u;
const HTTP_URL = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/u;

function buildLinkHtml(url: string, label: string): string {
  return `<a href="${escapeHtmlText(url)}">${escapeHtmlText(label)}</a>`;
}

function buildTextWithLinkedUrlsHtml(text: string): string {
  return text
    .split(HTTP_URL)
    .map((part, index) =>
      index % 2 === 1 ? buildLinkHtml(part, part) : escapeHtmlText(part),
    )
    .join("");
}

function buildLinkedReferenceLineHtml(line: string): string | null {
  const { message, url, number } =
    LINE_ENDING_IN_GITHUB_URL.exec(line)?.groups ?? {};
  if (!message || !url || !number) return null;
  const reference = new RegExp(`(?<![\\w/#])#${number}(?!\\w)`, "u").exec(
    message,
  );
  if (reference === null) return null;
  const label = reference[0];
  return [
    buildTextWithLinkedUrlsHtml(message.slice(0, reference.index)),
    buildLinkHtml(url, label),
    buildTextWithLinkedUrlsHtml(message.slice(reference.index + label.length)),
  ].join("");
}

export function buildGithubReferenceClipboardHtml(
  text: string,
): string | undefined {
  const lines = text.split("\n").map((line) => ({
    line,
    linkedHtml: buildLinkedReferenceLineHtml(line),
  }));
  if (lines.every(({ linkedHtml }) => linkedHtml === null)) return undefined;
  return lines
    .map(
      ({ line, linkedHtml }) => linkedHtml ?? buildTextWithLinkedUrlsHtml(line),
    )
    .join("<br>");
}
