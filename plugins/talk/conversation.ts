import type { Agent, AgentReply } from "./agent.js";
import { delay, type Chime, type ConversationAudio } from "./audio.js";
import {
  cleanTranscript,
  detectLanguage,
  finalSpeech,
  interimSpeech,
  isGoodbye,
  splitSentences,
} from "./speech-text.js";

const POLL_MS = 1_500;
const THINKING_CHIME_MS = 4_000;
const THINKING_CHIMES_FOR_MS = 30_000;
const FIRST_CHECK_IN_MS = 45_000;
const MAX_CHECK_IN_MS = 180_000;
const CHECK_IN_LISTEN_MS = 6_000;
const TAP_LISTEN_MS = 15_000;
const EMPTY_FINISH_POLLS = 3;
const MAX_RETRY_DELAY_MS = 15_000;
const OFFLINE_NOTICE_AFTER = 3;

export class TranscriptionUnavailableError extends Error {}

export type ConversationPhase =
  | "starting"
  | "needs-tap"
  | "listening"
  | "transcribing"
  | "working"
  | "speaking"
  | "ended";

export interface ConversationState {
  phase: ConversationPhase;
  heard: string;
  said: string;
  error: string | null;
}

export interface ConversationSettings {
  pauseMs: number;
  speechRate: number;
}

export interface ConversationOptions {
  audio: ConversationAudio;
  agent: Agent;
  transcribe(file: File, signal: AbortSignal): Promise<string>;
  settings: ConversationSettings;
  onChange(state: ConversationState): void;
  onLevel(level: number): void;
  onEnd(): void;
}

interface SpokenInterim {
  id: string | null;
  interim: string;
}

function isSameReply(reply: AgentReply, previous: AgentReply | null) {
  return reply.id === previous?.id && reply.text === previous.text;
}

function unheardSpeech(reply: AgentReply, spoken: SpokenInterim) {
  const speech = finalSpeech(reply.text);
  return spoken.id === reply.id && speech.startsWith(spoken.interim)
    ? speech.slice(spoken.interim.length).trim()
    : speech;
}

export class Conversation {
  private state: ConversationState = {
    phase: "starting",
    heard: "",
    said: "",
    error: null,
  };
  private readonly ending = new AbortController();
  private step = new AbortController();
  private finishTurn = new AbortController();
  private wantsToTalk = false;

  constructor(private readonly options: ConversationOptions) {}

  start(): void {
    this.options.audio.unlock();
    this.update({ error: null });
    void this.run().catch((cause: unknown) => this.pause(cause));
  }

  private async pause(cause: unknown): Promise<void> {
    if (this.ended) return;
    const error = cause instanceof Error ? cause.message : String(cause);
    this.update({ error });
    await this.say(error);
    if (!this.ended) this.update({ phase: "needs-tap" });
  }

  tap(): void {
    switch (this.state.phase) {
      case "needs-tap":
        this.start();
        return;
      case "listening":
        this.finishTurn.abort();
        return;
      case "working":
        this.wantsToTalk = true;
        this.step.abort();
        return;
      case "speaking":
        this.step.abort();
        return;
    }
  }

  end(): void {
    if (this.ending.signal.aborted) return;
    this.ending.abort();
    this.step.abort();
    this.update({ phase: "ended" });
    void this.options.audio
      .chime("ended")
      .finally(() => this.options.audio.close());
    this.options.onEnd();
  }

  private update(change: Partial<ConversationState>): void {
    this.state = { ...this.state, ...change };
    this.options.onChange(this.state);
  }

  private beginStep(phase: ConversationPhase): AbortSignal {
    this.step = new AbortController();
    if (this.ending.signal.aborted) this.step.abort();
    else this.update({ phase });
    return this.step.signal;
  }

  private get ended(): boolean {
    return this.ending.signal.aborted;
  }

  private async run(): Promise<void> {
    if ((await this.say("Go ahead.")) === "blocked") {
      this.update({ phase: "needs-tap" });
      return;
    }
    while (!this.ended) {
      let request = await this.hear(null);
      while (request !== null && !this.ended)
        request = await this.exchange(request);
    }
  }

  private async say(text: string): Promise<"spoken" | "blocked"> {
    const signal = this.beginStep("speaking");
    this.update({ said: text });
    return this.options.audio.speak(splitSentences(text), {
      language: detectLanguage(text),
      rate: this.options.settings.speechRate,
      signal,
    });
  }

  private chime(chime: Chime): Promise<void> {
    return this.ended ? Promise.resolve() : this.options.audio.chime(chime);
  }

  private async hear(giveUpAfterMs: number | null): Promise<string | null> {
    while (!this.ended) {
      const signal = this.beginStep("listening");
      this.finishTurn = new AbortController();
      const recording = await this.options.audio.listen({
        pauseMs: this.options.settings.pauseMs,
        giveUpAfterMs,
        signal,
        finish: this.finishTurn.signal,
        onLevel: this.options.onLevel,
      });
      if (recording === null) {
        if (giveUpAfterMs !== null) return null;
        continue;
      }
      const transcribing = this.beginStep("transcribing");
      await this.chime("heard");
      const text = await this.transcribe(recording, transcribing);
      if (this.ended) return null;
      if (text === null) {
        await this.say("I couldn't transcribe that. Please say it again.");
        continue;
      }
      if (text === "") {
        if (giveUpAfterMs !== null) return null;
        continue;
      }
      this.update({ heard: text });
      if (isGoodbye(text)) {
        await this.say("Bye.");
        this.end();
        return null;
      }
      return text;
    }
    return null;
  }

  private async transcribe(
    recording: File,
    signal: AbortSignal,
  ): Promise<string | null> {
    for (const retryDelay of [1_000, null]) {
      try {
        return cleanTranscript(
          await this.options.transcribe(recording, signal),
        );
      } catch (error) {
        if (error instanceof TranscriptionUnavailableError) throw error;
        if (signal.aborted || retryDelay === null) return null;
        await delay(retryDelay, signal);
      }
    }
    return null;
  }

  private async keepTrying<T>(call: () => Promise<T>): Promise<T | null> {
    for (let failures = 0; !this.ended;) {
      try {
        return await call();
      } catch {
        failures += 1;
        if (failures === OFFLINE_NOTICE_AFTER) {
          await this.say("I can't reach bb. I'll keep trying.");
          this.beginStep("working");
        }
        await delay(
          Math.min(1_000 * 2 ** failures, MAX_RETRY_DELAY_MS),
          this.ending.signal,
        );
      }
    }
    return null;
  }

  private async exchange(request: string): Promise<string | null> {
    this.beginStep("working");
    const sent = await this.keepTrying(async () => ({
      seq: await this.options.agent.send(request),
    }));
    return sent === null ? null : this.follow(sent.seq);
  }

  private async follow(sinceSeq: number | null): Promise<string | null> {
    const startedAt = Date.now();
    let spokenInterim: SpokenInterim = { id: null, interim: "" };
    let previous: AgentReply | null = null;
    let toldAboutScreen = false;
    let emptyFinishes = 0;
    let checkInMs = FIRST_CHECK_IN_MS;
    let nextCheckInAt = startedAt + checkInMs;
    let lastSoundAt = startedAt;
    let signal = this.beginStep("working");

    while (!this.ended) {
      const progress = await this.keepTrying(() =>
        this.options.agent.progress(sinceSeq),
      );
      if (progress === null) return null;
      const { reply } = progress;

      if (progress.status !== "working") {
        if (reply === null && ++emptyFinishes < EMPTY_FINISH_POLLS) {
          await delay(POLL_MS, signal);
          continue;
        }
        const unheard =
          reply === null ? "" : unheardSpeech(reply, spokenInterim);
        if (progress.status === "failed")
          await this.say(`${unheard} The turn failed with an error.`.trim());
        else if (unheard !== "") await this.say(unheard);
        else if (reply === null) await this.say("Done.");
        return null;
      }

      if (
        reply !== null &&
        reply.id !== spokenInterim.id &&
        isSameReply(reply, previous)
      ) {
        const interim = interimSpeech(reply.text);
        spokenInterim = { id: reply.id, interim };
        if (interim !== "") {
          await this.say(interim);
          lastSoundAt = Date.now();
          signal = this.beginStep("working");
        }
      }
      previous = reply;
      if (progress.needsScreen && !toldAboutScreen) {
        toldAboutScreen = true;
        await this.say("It's waiting for an answer on your screen.");
        signal = this.beginStep("working");
      }

      const now = Date.now();
      if (this.wantsToTalk || now >= nextCheckInAt) {
        const invited = this.wantsToTalk;
        this.wantsToTalk = false;
        if (!invited) await this.say("Still working.");
        const request = await this.hear(
          invited ? TAP_LISTEN_MS : CHECK_IN_LISTEN_MS,
        );
        if (request !== null) return request;
        checkInMs = Math.min(checkInMs * 2, MAX_CHECK_IN_MS);
        nextCheckInAt = Date.now() + checkInMs;
        lastSoundAt = Date.now();
        signal = this.beginStep("working");
        continue;
      }
      if (
        now - startedAt < THINKING_CHIMES_FOR_MS &&
        now - lastSoundAt >= THINKING_CHIME_MS
      ) {
        lastSoundAt = now;
        void this.chime("thinking");
      }
      await delay(POLL_MS, signal);
    }
    return null;
  }
}
