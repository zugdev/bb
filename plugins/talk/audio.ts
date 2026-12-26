import type { SpokenLanguage } from "./speech-text.js";
import { TurnDetector } from "./turn-detector.js";

const SAMPLE_INTERVAL_MS = 50;
const ROLL_AFTER_MS = 5_000;
const ROLL_QUIET_MS = 700;
const DEAD_MICROPHONE_MS = 3_000;
const REOPEN_DELAY_MS = 500;
const SPEECH_START_TIMEOUT_MS = 8_000;
const SPEECH_MS_PER_CHAR = 150;
const RESUME_TIMEOUT_MS = 300;
const CHIME_TAIL_MS = 120;
const VOICE_BAND = { lowHz: 250, highHz: 3_800 };
const RECORDING_TYPES = [
  { mimeType: "audio/webm", extension: "webm" },
  { mimeType: "audio/mp4", extension: "mp4" },
  { mimeType: "audio/ogg", extension: "ogg" },
];

export type Chime = "listening" | "heard" | "thinking" | "ended";

const CHIMES: Record<
  Chime,
  { notes: readonly number[]; volume: number; noteMs: number }
> = {
  listening: { notes: [520, 780], volume: 0.16, noteMs: 90 },
  heard: { notes: [780, 520], volume: 0.12, noteMs: 90 },
  thinking: { notes: [330], volume: 0.05, noteMs: 120 },
  ended: { notes: [520, 390, 260], volume: 0.14, noteMs: 110 },
};

export interface ListenOptions {
  pauseMs: number;
  giveUpAfterMs: number | null;
  signal: AbortSignal;
  finish: AbortSignal;
  onLevel(level: number): void;
}

export type SpeakResult = "spoken" | "blocked";

export interface ConversationAudio {
  unlock(): void;
  listen(options: ListenOptions): Promise<File | null>;
  speak(
    sentences: readonly string[],
    options: { language: SpokenLanguage; rate: number; signal: AbortSignal },
  ): Promise<SpeakResult>;
  chime(chime: Chime): Promise<void>;
  close(): void;
}

export class MicrophoneError extends Error {}

export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish);
  });
}

function startRecorder(stream: MediaStream) {
  const type = RECORDING_TYPES.find(({ mimeType }) =>
    MediaRecorder.isTypeSupported(mimeType),
  );
  const recorder = new MediaRecorder(
    stream,
    type === undefined ? {} : { mimeType: type.mimeType },
  );
  const chunks: Blob[] = [];
  recorder.ondataavailable = ({ data }) => {
    if (data.size > 0) chunks.push(data);
  };
  recorder.start();
  const startedAt = performance.now();
  return {
    age: (now: number) => now - startedAt,
    stop: () =>
      new Promise<File>((resolve) => {
        const build = () => {
          const mimeType = recorder.mimeType || (type?.mimeType ?? "audio/mp4");
          resolve(
            new File(chunks, `talk.${type?.extension ?? "mp4"}`, {
              type: mimeType,
            }),
          );
        };
        if (recorder.state === "inactive") return build();
        recorder.onstop = build;
        recorder.stop();
      }),
  };
}

function openVoiceBandMeter(context: AudioContext, stream: MediaStream) {
  const source = context.createMediaStreamSource(stream);
  const highpass = new BiquadFilterNode(context, {
    type: "highpass",
    frequency: VOICE_BAND.lowHz,
  });
  const lowpass = new BiquadFilterNode(context, {
    type: "lowpass",
    frequency: VOICE_BAND.highHz,
  });
  const analyser = new AnalyserNode(context, { fftSize: 2048 });
  source.connect(highpass).connect(lowpass).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return {
    read() {
      if (context.state !== "running") return 0;
      analyser.getFloatTimeDomainData(samples);
      return Math.sqrt(
        samples.reduce((sum, sample) => sum + sample * sample, 0) /
          samples.length,
      );
    },
    close() {
      source.disconnect();
      highpass.disconnect();
      lowpass.disconnect();
      analyser.disconnect();
    },
  };
}

function openMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
}

function microphoneError(cause: unknown): MicrophoneError {
  const name = cause instanceof DOMException ? cause.name : "";
  return new MicrophoneError(
    name === "NotAllowedError"
      ? "Talk needs the microphone. Allow it for bb, then tap to start."
      : "I can't open the microphone. Tap to try again.",
    { cause },
  );
}

async function listenOnce(
  context: AudioContext,
  stream: MediaStream,
  { pauseMs, giveUpAfterMs, signal, finish, onLevel }: ListenOptions,
  announceReady: () => Promise<void>,
): Promise<File | "nothing" | "microphone-lost"> {
  await announceReady();
  const meter = openVoiceBandMeter(context, stream);
  const detector = new TurnDetector(pauseMs);
  let recorder = startRecorder(stream);
  const openedAt = performance.now();
  let lastSignalAt = openedAt;
  try {
    while (true) {
      await delay(SAMPLE_INTERVAL_MS, signal);
      if (signal.aborted) return "nothing";
      if (finish.aborted) return await recorder.stop();
      const now = performance.now();
      const level = meter.read();
      onLevel(level);
      if (level > 0) lastSignalAt = now;
      const phase = detector.push(level, now);
      if (phase === "done") return await recorder.stop();
      const lost =
        stream.getAudioTracks().some((track) => track.readyState === "ended") ||
        now - lastSignalAt > DEAD_MICROPHONE_MS;
      if (lost)
        return phase === "speaking" ? await recorder.stop() : "microphone-lost";
      if (phase === "speaking") continue;
      const quietMs = detector.quietFor(now);
      if (
        giveUpAfterMs !== null &&
        now - openedAt > giveUpAfterMs &&
        quietMs > ROLL_QUIET_MS
      )
        return "nothing";
      if (recorder.age(now) > ROLL_AFTER_MS && quietMs > ROLL_QUIET_MS) {
        const stale = recorder;
        recorder = startRecorder(stream);
        void stale.stop();
      }
    }
  } finally {
    onLevel(0);
    meter.close();
    void recorder.stop();
  }
}

function pickVoice(language: SpokenLanguage): SpeechSynthesisVoice | null {
  return (
    speechSynthesis
      .getVoices()
      .find(
        (voice) =>
          voice.lang.replace("_", "-") === language &&
          /premium|enhanced|siri/iu.test(`${voice.name} ${voice.voiceURI}`),
      ) ?? null
  );
}

function speakSentence(
  text: string,
  {
    language,
    rate,
    signal,
  }: { language: SpokenLanguage; rate: number; signal: AbortSignal },
): Promise<SpeakResult> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve("spoken");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language;
    utterance.rate = rate;
    utterance.voice = pickVoice(language);
    const finish = (result: SpeakResult) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      utterance.onstart = utterance.onend = utterance.onerror = null;
      resolve(result);
    };
    const stop = () => {
      speechSynthesis.cancel();
      finish("spoken");
    };
    let timer = setTimeout(() => {
      speechSynthesis.cancel();
      finish("blocked");
    }, SPEECH_START_TIMEOUT_MS);
    utterance.onstart = () => {
      clearTimeout(timer);
      timer = setTimeout(
        stop,
        SPEECH_START_TIMEOUT_MS + (text.length * SPEECH_MS_PER_CHAR) / rate,
      );
    };
    utterance.onend = () => finish("spoken");
    utterance.onerror = ({ error }) =>
      finish(error === "not-allowed" ? "blocked" : "spoken");
    signal.addEventListener("abort", stop);
    speechSynthesis.speak(utterance);
  });
}

export function openConversationAudio(): ConversationAudio {
  const context = new AudioContext();
  let microphoneWorked = false;

  const resume = () =>
    Promise.race([context.resume().catch(() => {}), delay(RESUME_TIMEOUT_MS)]);

  const chime = async (name: Chime) => {
    if (context.state !== "running") await resume();
    if (context.state !== "running") return;
    const { notes, volume, noteMs } = CHIMES[name];
    notes.forEach((frequency, index) => {
      const start = context.currentTime + (index * noteMs) / 1_000;
      const end = start + noteMs / 1_000;
      const gain = new GainNode(context, { gain: 0 });
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume, start + 0.015);
      gain.gain.linearRampToValueAtTime(0, end);
      const oscillator = new OscillatorNode(context, { frequency });
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(end);
    });
    await delay(notes.length * noteMs + CHIME_TAIL_MS);
  };

  return {
    unlock() {
      void resume();
      speechSynthesis.speak(new SpeechSynthesisUtterance(" "));
    },
    async listen(options) {
      while (!options.signal.aborted) {
        const stream = await openMicrophone().catch((cause: unknown) => {
          if (!microphoneWorked) throw microphoneError(cause);
          return null;
        });
        if (stream !== null) {
          microphoneWorked = true;
          try {
            const heard = await listenOnce(context, stream, options, () =>
              chime("listening"),
            );
            if (heard === "nothing") return null;
            if (heard !== "microphone-lost") return heard;
          } finally {
            stream.getTracks().forEach((track) => track.stop());
          }
        }
        await delay(REOPEN_DELAY_MS, options.signal);
      }
      return null;
    },
    async speak(sentences, options) {
      for (const sentence of sentences) {
        if ((await speakSentence(sentence, options)) === "blocked")
          return "blocked";
      }
      return "spoken";
    },
    chime,
    close() {
      speechSynthesis.cancel();
      void context.close().catch(() => {});
    },
  };
}

export function talkUnsupportedReason(): string | null {
  if (!window.isSecureContext)
    return "Talk needs an HTTPS connection to this server.";
  if (
    navigator.mediaDevices?.getUserMedia === undefined ||
    typeof MediaRecorder === "undefined" ||
    typeof AudioContext === "undefined"
  )
    return "This browser can't record from the microphone.";
  if (typeof speechSynthesis === "undefined")
    return "This browser can't speak replies.";
  return null;
}

export function keepScreenAwake(): () => void {
  let released = false;
  let sentinel: WakeLockSentinel | null = null;
  const request = async () => {
    if (released || document.visibilityState !== "visible") return;
    try {
      const next = await navigator.wakeLock.request("screen");
      if (released) await next.release();
      else sentinel = next;
    } catch {
      sentinel = null;
    }
  };
  const onVisible = () => void request();
  if ("wakeLock" in navigator) {
    void request();
    document.addEventListener("visibilitychange", onVisible);
  }
  return () => {
    released = true;
    document.removeEventListener("visibilitychange", onVisible);
    void sentinel?.release().catch(() => {});
  };
}
