import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { experimental_BbHttpError as BbHttpError } from "@get-bb/plugin-sdk";
import {
  definePluginApp,
  experimental_THREAD_ACTION_GROUPS as GROUPS,
  useSettings,
  type BbNavigate,
  type PluginBrowserBbSdk,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@bb/shared-ui/button";
import { z } from "zod";
import { ActivityMotion } from "@/components/ui/activity-motion";
import { isNonImeKey } from "@/lib/ime-keyboard";
import { threadAgent } from "./agent.js";
import {
  keepScreenAwake,
  openConversationAudio,
  talkUnsupportedReason,
  type ConversationAudio,
} from "./audio.js";
import {
  Conversation,
  TranscriptionUnavailableError,
  type ConversationPhase,
  type ConversationSettings,
  type ConversationState,
} from "./conversation.js";

const PHASE_LABELS: Record<ConversationPhase, string> = {
  starting: "Starting",
  "needs-tap": "Tap to start",
  listening: "Listening",
  transcribing: "Got it",
  working: "Working",
  speaking: "Speaking",
  ended: "Ended",
};

const PHASE_HINTS: Record<ConversationPhase, string> = {
  starting: "",
  "needs-tap": "",
  listening: "Pause when you're done, or tap to send now. Say goodbye to end.",
  transcribing: "",
  working: "Tap to add something.",
  speaking: "Tap to interrupt.",
  ended: "",
};

type Call =
  | { status: "unsupported"; reason: string }
  | {
      status: "open";
      audio: ConversationAudio;
      sdk: PluginBrowserBbSdk;
      threadId: Promise<string>;
    };

const callListeners = new Set<() => void>();
let currentCall: Call | null = null;

function setCall(next: Call | null) {
  currentCall = next;
  for (const listener of callListeners) listener();
}

function subscribeToCall(listener: () => void) {
  callListeners.add(listener);
  return () => {
    callListeners.delete(listener);
  };
}

function startCall(
  sdk: PluginBrowserBbSdk,
  navigate: BbNavigate,
  threadId: Promise<string>,
) {
  void threadId.then((id) => navigate.toThread(id)).catch(() => {});
  if (currentCall !== null) return;
  const reason = talkUnsupportedReason();
  if (reason !== null) {
    setCall({ status: "unsupported", reason });
    return;
  }
  const audio = openConversationAudio();
  audio.unlock();
  setCall({ status: "open", audio, sdk, threadId });
}

async function assistantThreadId(sdk: PluginBrowserBbSdk): Promise<string> {
  const { threadId } = await sdk.plugins.callRpc({
    pluginId: "assistant",
    method: "assistant.thread",
    input: {},
    outputSchema: z.object({ threadId: z.string() }),
  });
  return threadId;
}

async function transcribe(
  sdk: PluginBrowserBbSdk,
  file: File,
  signal: AbortSignal,
): Promise<string> {
  try {
    return (await sdk.system.transcribeVoice({ file, signal })).text;
  } catch (cause) {
    if (cause instanceof BbHttpError && cause.code === "not_configured")
      throw new TranscriptionUnavailableError(
        "Voice transcription isn't set up in bb's settings.",
        { cause },
      );
    throw cause;
  }
}

function useConversation(
  call: Extract<Call, { status: "open" }>,
  settings: ConversationSettings,
  onLevel: (level: number) => void,
) {
  const [state, setState] = useState<ConversationState>({
    phase: "starting",
    heard: "",
    said: "",
    error: null,
  });
  const conversation = useRef<Conversation | null>(null);

  useEffect(() => {
    let closed = false;
    const letScreenSleep = keepScreenAwake();
    call.threadId.then(
      (threadId) => {
        if (closed) return;
        conversation.current = new Conversation({
          audio: call.audio,
          agent: threadAgent(call.sdk, threadId),
          transcribe: (file, signal) => transcribe(call.sdk, file, signal),
          settings,
          onChange: setState,
          onLevel,
          onEnd: () => setCall(null),
        });
        conversation.current.start();
      },
      (cause: unknown) => {
        if (closed) return;
        setState((current) => ({
          ...current,
          phase: "ended",
          error: cause instanceof Error ? cause.message : String(cause),
        }));
      },
    );
    return () => {
      closed = true;
      letScreenSleep();
      if (conversation.current === null) call.audio.close();
      else conversation.current.end();
    };
  }, [call, onLevel, settings]);

  return { state, tap: () => conversation.current?.tap() };
}

function TalkSurface({
  label,
  hint = "",
  state,
  onTap,
  levelRef,
}: {
  label: string;
  hint?: string;
  state?: ConversationState;
  onTap?: () => void;
  levelRef?: RefObject<HTMLSpanElement | null>;
}) {
  const surface = useRef<HTMLButtonElement>(null);
  useEffect(() => surface.current?.focus(), []);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Talk"
      className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground"
      onKeyDown={(event) => {
        if (isNonImeKey(event, "Escape")) setCall(null);
      }}
    >
      <button
        ref={surface}
        type="button"
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-8 px-6 text-center outline-none"
        onClick={onTap}
      >
        <ActivityMotion
          motion="pulse"
          active={state?.phase === "working" || state?.phase === "transcribing"}
          className="flex size-48 items-center justify-center"
        >
          <span
            ref={levelRef}
            className={`size-28 rounded-full transition-transform duration-100 ${
              state?.phase === "listening" ? "bg-primary" : "bg-muted"
            }`}
          />
        </ActivityMotion>
        <span role="status" className="text-3xl font-medium">
          {label}
        </span>
        <span className="min-h-6 text-base text-muted-foreground">{hint}</span>
        {state === undefined ? null : (
          <span className="flex w-full max-w-xl flex-col gap-3 text-lg">
            {state.error === null ? null : (
              <span className="text-destructive">{state.error}</span>
            )}
            {state.heard === "" ? null : (
              <span className="line-clamp-3 text-muted-foreground">
                {state.heard}
              </span>
            )}
            {state.said === "" || state.said === state.error ? null : (
              <span className="line-clamp-6">{state.said}</span>
            )}
          </span>
        )}
      </button>
      <div className="p-6">
        <Button
          type="button"
          variant="outline"
          className="h-16 w-full text-lg"
          onClick={() => setCall(null)}
        >
          End
        </Button>
      </div>
    </div>
  );
}

function OpenCall({
  call,
  settings,
}: {
  call: Extract<Call, { status: "open" }>;
  settings: ConversationSettings;
}) {
  const levelRef = useRef<HTMLSpanElement>(null);
  const [onLevel] = useState(() => (level: number) => {
    if (levelRef.current !== null)
      levelRef.current.style.transform = `scale(${1 + Math.min(level * 6, 0.7)})`;
  });
  const [callSettings] = useState(settings);
  const { state, tap } = useConversation(call, callSettings, onLevel);
  return (
    <TalkSurface
      label={PHASE_LABELS[state.phase]}
      hint={PHASE_HINTS[state.phase]}
      state={state}
      onTap={tap}
      levelRef={levelRef}
    />
  );
}

function TalkOverlay() {
  const call = useSyncExternalStore(subscribeToCall, () => currentCall);
  const { values } = useSettings();
  if (call === null) return null;
  if (call.status === "unsupported") return <TalkSurface label={call.reason} />;
  if (values === undefined) return <TalkSurface label="Starting" />;
  return (
    <OpenCall
      call={call}
      settings={{
        pauseMs: Number(values.pauseSeconds) * 1_000,
        speechRate: Number(values.speechRate),
      }}
    />
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "talk", component: TalkOverlay });
  app.commands.register({
    id: "talk",
    title: "Talk with Assistant",
    experimental_navigation: { title: "Talk", icon: "MessageSquare" },
    run: ({ sdk, navigate }) =>
      startCall(sdk, navigate, assistantThreadId(sdk)),
  });
  app.slots.experimental_threadAction({
    id: "talk",
    title: "Talk",
    icon: "Mic",
    group: GROUPS.open,
    order: 6,
    item: ({ thread, sdk, navigate }) =>
      thread.archivedAt === null
        ? {
            label: "Talk",
            icon: "Mic",
            run: () => startCall(sdk, navigate, Promise.resolve(thread.id)),
          }
        : null,
  });
});
