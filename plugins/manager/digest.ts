const MAX_DIGEST_CHARS = 280;

function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*(#+|>|[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/[*`]/g, "");
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= MAX_DIGEST_CHARS
    ? flat
    : `${flat.slice(0, MAX_DIGEST_CHARS - 1).trimEnd()}…`;
}

export interface Digest {
  text: string;
  asksQuestion: boolean;
}

export function digestOutput(output: string | null): Digest {
  if (output === null) return { text: "", asksQuestion: false };
  const paragraphs = plainText(output)
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "" && !/^sources:/i.test(paragraph));
  const tail = paragraphs.slice(-3);
  const questionIndex = tail.findLastIndex((paragraph) =>
    paragraph.includes("?"),
  );
  return {
    text: clip(
      tail.slice(questionIndex === -1 ? -1 : questionIndex).join(" · "),
    ),
    asksQuestion: questionIndex !== -1,
  };
}
