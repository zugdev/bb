const MAX_SPOKEN_CHARS = 900;
const MAX_INTERIM_CHARS = 220;
const REST_ON_SCREEN = "The rest is in the thread.";

const PORTUGUESE_WORDS =
  /(?<!\p{L})(que|não|você|para|com|uma|está|são|mais|foi|seu|sua|pra|isso|também|já|vou|tem|os|do|da|em)(?!\p{L})/giu;
const ENGLISH_WORDS =
  /(?<!\p{L})(the|and|you|is|are|to|of|it|that|for|with|was|have|this|your|on|in|not|i'm|i'll)(?!\p{L})/giu;

export type SpokenLanguage = "pt-BR" | "en-US";

export function detectLanguage(text: string): SpokenLanguage {
  const portuguese = text.match(PORTUGUESE_WORDS)?.length ?? 0;
  const english = text.match(ENGLISH_WORDS)?.length ?? 0;
  return portuguese > english ? "pt-BR" : "en-US";
}

function endWithPunctuation(line: string): string {
  return line === "" || /[.!?:;,…]$/u.test(line) ? line : `${line}.`;
}

export function splitSentences(text: string): string[] {
  return (text.match(/[^.!?…]+(?:[.!?…]+(?=\s|$)|[.!?…]+|$)/gu) ?? [])
    .reduce<string[]>((sentences, part) => {
      const previous = sentences.at(-1);
      if (
        previous !== undefined &&
        !/\s$/u.test(previous) &&
        !/^\s/u.test(part)
      )
        sentences[sentences.length - 1] = previous + part;
      else sentences.push(part);
      return sentences;
    }, [])
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));
}

function takeSentences(text: string, maxChars: number): string {
  const taken: string[] = [];
  let length = 0;
  for (const sentence of splitSentences(text)) {
    if (taken.length > 0 && length + sentence.length > maxChars) break;
    taken.push(sentence);
    length += sentence.length + 1;
  }
  return taken.join(" ");
}

export function plainSpeech(markdown: string): string {
  const [beforeRule = "", ...afterRule] = markdown
    .replace(/^(`{3,}|~{3,})[\s\S]*?(?:^\1.*$|(?![\s\S]))/gmu, "")
    .split(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/mu);
  const spoken = beforeRule.trim() === "" ? afterRule.join("\n") : beforeRule;
  return spoken
    .split("\n")
    .filter((line) => !/^\s*(?:\||::)/u.test(line))
    .map((line) =>
      endWithPunctuation(
        line
          .replace(/!\[[^\]]*\]\([^)]*\)/gu, "")
          .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
          .replace(/https?:\/\/\S+/gu, "a link")
          .replace(/@thread:\S+/gu, "that thread")
          .replace(/<[^>]+>/gu, "")
          .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/u, "")
          .replace(/[*`~]+/gu, "")
          .replace(/(?<!\p{L})_+|_+(?!\p{L})/gu, "")
          .replace(/\s+/gu, " ")
          .trim(),
      ),
    )
    .filter((line) => line !== "")
    .join(" ");
}

export function finalSpeech(markdown: string): string {
  const speech = plainSpeech(markdown);
  const spoken = takeSentences(speech, MAX_SPOKEN_CHARS);
  return spoken.length < speech.length - 1
    ? `${spoken} ${REST_ON_SCREEN}`
    : spoken;
}

export function interimSpeech(markdown: string): string {
  return takeSentences(plainSpeech(markdown), MAX_INTERIM_CHARS);
}

export function cleanTranscript(transcript: string): string {
  return transcript
    .replace(/^[\s.,…]+/u, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export function isGoodbye(transcript: string): boolean {
  return /^(?:ok(?:ay)?,? )?(?:goodbye|bye(?: bye)?|hang up|stop listening|end (?:the )?(?:conversation|call)|tchau|pode desligar|(?:encerrar|encerra)(?: a)? conversa)$/iu.test(
    transcript.trim().replace(/[.!?,]+$/u, ""),
  );
}
