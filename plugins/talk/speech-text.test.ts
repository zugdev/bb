import { expect, it } from "vitest";
import {
  cleanTranscript,
  detectLanguage,
  finalSpeech,
  interimSpeech,
  isGoodbye,
  plainSpeech,
  splitSentences,
} from "./speech-text.js";

it("speaks prose and skips code, tables, urls and markup", () => {
  expect(
    plainSpeech(
      [
        "## Result",
        "I fixed **the bug** in `useVoiceInput` and opened [the PR](https://x.dev/1).",
        "",
        "```ts",
        "const secret = 1;",
        "```",
        "| a | b |",
        "|---|---|",
        "- See https://x.dev/2",
        "::card{id=1}",
      ].join("\n"),
    ),
  ).toBe(
    "Result. I fixed the bug in useVoiceInput and opened the PR. See a link.",
  );
});

it("speaks only what comes before the rule", () => {
  expect(finalSpeech("It passed.\n\n---\n\nDetails here.")).toBe("It passed.");
});

it("caps a long reply and says there is more", () => {
  const speech = finalSpeech("This sentence is spoken aloud. ".repeat(80));
  expect(speech.length).toBeLessThan(950);
  expect(speech).toMatch(/The rest is in the thread\.$/u);
});

it("starts a final reply with the words already spoken from it", () => {
  const reply = "I'm checking the tests now. ".repeat(20);
  expect(finalSpeech(reply).startsWith(interimSpeech(reply))).toBe(true);
});

it("keeps decimals and file names in one sentence", () => {
  expect(splitSentences("It took 3.5 seconds in app.tsx. Done!")).toEqual([
    "It took 3.5 seconds in app.tsx.",
    "Done!",
  ]);
});

it("picks the voice's language from the text", () => {
  expect(detectLanguage("Já terminei, os testes estão passando.")).toBe(
    "pt-BR",
  );
  expect(detectLanguage("I'm done and the tests pass.")).toBe("en-US");
});

it("ends only on a bare goodbye", () => {
  expect(isGoodbye("Goodbye.")).toBe(true);
  expect(isGoodbye("Tchau!")).toBe(true);
  expect(isGoodbye("Add a goodbye message to the page")).toBe(false);
});

it("drops the stray dots a transcript of silence leaves", () => {
  expect(cleanTranscript(".  What time is it?  Tell me.")).toBe(
    "What time is it? Tell me.",
  );
  expect(cleanTranscript(" . ")).toBe("");
});
