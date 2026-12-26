import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentProgress } from "./agent.js";
import type { ConversationAudio, SpeakResult } from "./audio.js";
import {
  Conversation,
  TranscriptionUnavailableError,
  type ConversationState,
} from "./conversation.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const recording = new File(["audio"], "talk.webm");

function working(text?: string): AgentProgress {
  return {
    status: "working",
    needsScreen: false,
    reply: text === undefined ? null : { id: "reply", text },
  };
}

function finished(text: string): AgentProgress {
  return { ...working(text), status: "finished" };
}

function setUp({
  transcripts,
  progress = [],
}: {
  transcripts: (string | Error)[];
  progress?: AgentProgress[];
}) {
  const spoken: string[] = [];
  const states: ConversationState[] = [];
  const speechBlocks: SpeakResult[] = [];
  const checkInGaps: (number | null)[] = [];
  const audio: ConversationAudio = {
    unlock: vi.fn(),
    listen: vi.fn<ConversationAudio["listen"]>(
      ({ giveUpAfterMs, signal, finish }) => {
        checkInGaps.push(giveUpAfterMs);
        if (giveUpAfterMs !== null) return Promise.resolve(null);
        if (transcripts.length > 0) return Promise.resolve(recording);
        return new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve(null));
          finish.addEventListener("abort", () => resolve(recording));
        });
      },
    ),
    speak: vi.fn<ConversationAudio["speak"]>(async (sentences) => {
      const result = speechBlocks.shift() ?? "spoken";
      if (result === "spoken") spoken.push(sentences.join(" "));
      return result;
    }),
    chime: vi.fn(async () => {}),
    close: vi.fn(),
  };
  const agent = {
    send: vi.fn<(text: string) => Promise<number | null>>(async () => 1),
    progress: vi.fn(async () =>
      progress.length > 1 ? progress.shift()! : progress[0]!,
    ),
  };
  const onEnd = vi.fn();
  const conversation = new Conversation({
    audio,
    agent,
    transcribe: async () => {
      const next = transcripts.shift() ?? "";
      if (next instanceof Error) throw next;
      return next;
    },
    settings: { pauseMs: 1_500, speechRate: 1 },
    onChange: (state) => states.push(state),
    onLevel: () => {},
    onEnd,
  });
  const phase = () => states.at(-1)?.phase;
  return {
    conversation,
    audio,
    agent,
    spoken,
    speechBlocks,
    checkInGaps,
    onEnd,
    phase,
    states,
  };
}

it("goes back and forth until the user says goodbye", async () => {
  const talk = setUp({
    transcripts: ["How are the tests?", "Goodbye."],
    progress: [working(), finished("They pass.")],
  });
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(talk.agent.send).toHaveBeenCalledExactlyOnceWith("How are the tests?");
  expect(talk.spoken).toEqual(["Go ahead.", "They pass.", "Bye."]);
  expect(talk.onEnd).toHaveBeenCalledOnce();
  expect(talk.audio.close).toHaveBeenCalledOnce();
});

it("speaks an update once and then only the rest of the reply", async () => {
  const talk = setUp({
    transcripts: ["Check it"],
    progress: [
      working("I'm looking now."),
      working("I'm looking now."),
      working("I'm looking now."),
      finished("I'm looking now. It works."),
    ],
  });
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(talk.spoken).toEqual(["Go ahead.", "I'm looking now.", "It works."]);
  expect(talk.phase()).toBe("listening");
});

it("checks in during a slow turn, less often each time", async () => {
  const talk = setUp({ transcripts: ["Build it"], progress: [working()] });
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(talk.spoken).toEqual([
    "Go ahead.",
    "Still working.",
    "Still working.",
  ]);
  expect(talk.checkInGaps).toEqual([null, 6_000, 6_000]);
  talk.conversation.end();
});

it("retries a failed send and says when bb is unreachable", async () => {
  const talk = setUp({
    transcripts: ["Deploy it"],
    progress: [finished("Deployed.")],
  });
  for (let failure = 0; failure < 3; failure += 1)
    talk.agent.send.mockRejectedValueOnce(new Error("offline"));
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(40_000);
  expect(talk.agent.send).toHaveBeenCalledTimes(4);
  expect(talk.spoken).toEqual([
    "Go ahead.",
    "I can't reach bb. I'll keep trying.",
    "Deployed.",
  ]);
});

it("asks again when a recording can't be transcribed twice", async () => {
  const talk = setUp({
    transcripts: [new Error("502"), new Error("502"), "Hello"],
    progress: [finished("Hi.")],
  });
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(talk.spoken).toEqual([
    "Go ahead.",
    "I couldn't transcribe that. Please say it again.",
    "Hi.",
  ]);
});

it("waits for a tap when the browser blocks speech", async () => {
  const talk = setUp({ transcripts: [] });
  talk.speechBlocks.push("blocked");
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(100);
  expect(talk.phase()).toBe("needs-tap");
  talk.conversation.tap();
  await vi.advanceTimersByTimeAsync(100);
  expect(talk.phase()).toBe("listening");
});

it("says why it stopped when transcription isn't set up", async () => {
  const talk = setUp({
    transcripts: [new TranscriptionUnavailableError("Not set up.")],
  });
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(talk.spoken).toEqual(["Go ahead.", "Not set up."]);
  expect(talk.states.at(-1)).toMatchObject({
    phase: "needs-tap",
    error: "Not set up.",
  });
});

it("says once that a question is waiting on screen", async () => {
  const talk = setUp({
    transcripts: ["Go"],
    progress: [{ ...working(), needsScreen: true }],
  });
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(talk.spoken).toEqual([
    "Go ahead.",
    "It's waiting for an answer on your screen.",
  ]);
  talk.conversation.end();
});

it("listens right away when tapped while the agent works", async () => {
  const talk = setUp({ transcripts: ["Go"], progress: [working()] });
  talk.conversation.start();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(talk.phase()).toBe("working");
  talk.conversation.tap();
  await vi.advanceTimersByTimeAsync(100);
  expect(talk.checkInGaps).toEqual([null, 15_000]);
  talk.conversation.end();
});
