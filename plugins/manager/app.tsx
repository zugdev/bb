import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_resolveThreadStatus,
  experimental_useEnvironment,
  experimental_useSidebarThreads,
  experimental_VoiceInputTextarea as VoiceInputTextarea,
  useBbNavigate,
  type BbNavigate,
  useSdk,
  experimental_useThreadActions,
  Markdown,
  type ExperimentalBadge,
  type ExperimentalEnvironment,
  type PluginThreadActionTarget,
  type PluginBrowserBbSdk,
  type PluginSidebarProject,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@bb/shared-ui/button";
import { Textarea } from "@bb/shared-ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { digestOutput } from "./digest";
import {
  groupByProject,
  URGENCY_LABELS,
  urgencyOf,
  type Urgency,
} from "./priority";
import { z } from "zod";
import { isNonImeKey } from "@/lib/ime-keyboard";

const MANAGER_PANEL_PATH = "manager";
const TALK_EVENT = "bb-manager:talk";

const NUDGE_TEXT =
  "I'm not around, so keep this moving without me. If you asked me something, pick the option you'd recommend and go. If that choice is destructive, outward facing or really mine to make, leave it and work on what doesn't depend on it: research the open questions, verify what you built, review your diff, add tests or tighten the plan. Only stop when nothing useful is left, and then tell me the blocker in one line.";

function sendText(sdk: PluginBrowserBbSdk, threadId: string, text: string) {
  return sdk.threads.send({
    threadId,
    input: [{ type: "text", text, mentions: [] }],
    mode: "auto",
  });
}

async function startEverything(
  sdk: PluginBrowserBbSdk,
  request: string,
): Promise<string> {
  const { threadId } = await sdk.plugins.callRpc({
    pluginId: "orchestrator",
    method: "orchestrator.start",
    input: { kind: "everything", request },
    outputSchema: z.object({ threadId: z.string() }),
  });
  return threadId;
}

interface Preset {
  label: string;
  text: string;
}

const EVERYTHING_PRESETS: readonly Preset[] = [
  {
    label: "Use up my limit",
    text: "I have usage limit left, so put it to work. Include snoozed threads and paused projects, personal ones like solvit and mercado first. Run everything on Opus 5.6 at high effort and get each one as far as possible. Tell every thread to unify complexity: merge duplicate paths into one, delete what nothing needs and leave a single way to do each thing. Skip what's finished or waits on a decision only I can make.",
  },
];

const QUICK_REPLIES: readonly Preset[] = [
  { label: "Nudge", text: NUDGE_TEXT },
  { label: "Ready?", text: "Is this ready, or is there more to do?" },
  { label: "Keep going", text: "Keep going." },
  {
    label: "Review & prep",
    text: "Do a round of review on your changes, fix what you find, and prep it to land.",
  },
  {
    label: "Simplify",
    text: "Look over your diff for anything you can delete or simplify, and apply it.",
  },
  {
    label: "Wrap up",
    text: "Wrap up: commit, push and open the PR, then tell me what's left for me.",
  },
];

interface WaitingThread {
  thread: PluginSidebarThread;
  indicator: string;
}

function waitingIndicator(
  thread: PluginSidebarThread,
  now: number,
): string | null {
  if (
    thread.parentThreadId !== null ||
    thread.archivedAt !== null ||
    thread.isHidden ||
    (thread.experimental_snoozedUntil ?? 0) > now
  ) {
    return null;
  }
  const status = experimental_resolveThreadStatus({
    thread,
    hiddenThreads: [],
    hasUnsubmittedDraft: false,
    rowStatus: null,
  });
  if (status.indicator === "waiting-for-input") return status.indicator;
  return status.isWorking ? null : status.indicator;
}

function useWaitingThreads() {
  const { threads, projects } = experimental_useSidebarThreads();
  const [now] = useState(Date.now);
  const waiting = useMemo(
    () =>
      threads.flatMap((thread): WaitingThread[] => {
        const indicator = waitingIndicator(thread, now);
        return indicator === null ? [] : [{ thread, indicator }];
      }),
    [now, threads],
  );
  return { waiting, projects };
}

function outputKey(thread: PluginSidebarThread): string {
  return `${thread.id}:${thread.latestAttentionAt}`;
}

function useOutputs(
  sdk: PluginBrowserBbSdk,
  threads: readonly PluginSidebarThread[],
): ReadonlyMap<string, string | null> {
  const [outputs, setOutputs] = useState<ReadonlyMap<string, string | null>>(
    new Map(),
  );
  const requested = useRef(new Set<string>());
  useEffect(() => {
    for (const thread of threads) {
      const key = outputKey(thread);
      if (requested.current.has(key)) continue;
      requested.current.add(key);
      sdk.threads
        .output({ threadId: thread.id })
        .then((result) => result.output)
        .catch(() => null)
        .then((output) =>
          setOutputs((current) => new Map(current).set(key, output)),
        );
    }
  }, [sdk, threads]);
  return outputs;
}

function outputOf(
  outputs: ReadonlyMap<string, string | null>,
  thread: PluginSidebarThread,
): string | null | undefined {
  return outputs.get(outputKey(thread));
}

function actionTarget(
  thread: PluginSidebarThread,
  environment: ExperimentalEnvironment | null,
): PluginThreadActionTarget {
  return {
    id: thread.id,
    projectId: thread.projectId,
    parentThreadId: thread.parentThreadId,
    parentNotifications: thread.parentNotifications,
    archivedAt: thread.archivedAt,
    pinnedAt: thread.pinnedAt,
    sectionId: thread.sectionId,
    isUnread: thread.isUnread,
    isHidden: thread.isHidden,
    status: thread.status,
    environment:
      environment === null
        ? null
        : {
            id: environment.id,
            path: environment.path,
            status: environment.status,
            hostLifecycle: environment.hostLifecycle,
          },
  };
}

const ACTION_BUTTON_CLASS = "h-7 gap-1.5 px-2 text-xs";

function ThreadActions({ thread }: { thread: PluginSidebarThread }) {
  const navigate = useBbNavigate();
  const { environment } = experimental_useEnvironment(
    thread.environment?.id ?? "",
  );
  const target = useMemo(
    () => actionTarget(thread, environment),
    [environment, thread],
  );
  const [snooze, archive] = experimental_useThreadActions(target, {
    keys: ["bb--core/snooze", "bb--core/archive"],
  });
  const choices = snooze?.action.choices;
  return (
    <div className="ml-auto flex shrink-0 gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={ACTION_BUTTON_CLASS}
        onClick={() => navigate.toThread(thread.id)}
      >
        <Icon name="ArrowUpRight" className="size-3.5" />
        Open
      </Button>
      {snooze === undefined || choices === undefined ? null : (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={ACTION_BUTTON_CLASS}
            >
              <Icon name="AlarmClock" className="size-3.5" />
              Snooze
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {choices.items.map((choice) => (
              <DropdownMenuItem
                key={choice.id}
                onSelect={() => void snooze.action.run(choice.id)}
              >
                {choice.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {archive === undefined ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={ACTION_BUTTON_CLASS}
          disabled={archive.action.disabled}
          onClick={() => void archive.action.run()}
        >
          <Icon name="Archive" className="size-3.5" />
          Archive
        </Button>
      )}
    </div>
  );
}

type PromptInput = "text" | "voice" | "listening";

const VOICE_TEXTAREA_CLASS =
  "field-sizing-content max-h-60 min-h-9 w-full resize-none rounded-md border border-input bg-transparent px-3 pt-2 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none disabled:opacity-50 max-md:pointer-coarse:text-base";

function startListening(container: HTMLElement | null) {
  container
    ?.querySelector<HTMLButtonElement>('[aria-label="Start voice input"]')
    ?.click();
}

function PromptBox({
  placeholder,
  presets,
  presetAction,
  input,
  onSend,
}: {
  placeholder: string;
  presets: readonly Preset[];
  presetAction: "send" | "fill";
  input: PromptInput;
  onSend: (text: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (input === "listening") startListening(container.current);
  }, [input]);

  const send = async (text: string) => {
    if (text.trim() === "" || sending || isListening) return;
    setSending(true);
    setError(null);
    try {
      await onSend(text);
      setDraft("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  };

  const fieldProps = {
    rows: 1,
    value: draft,
    placeholder,
    disabled: sending,
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (!isNonImeKey(event, "Enter") || event.shiftKey) return;
      event.preventDefault();
      void send(draft);
    },
  };

  return (
    <div ref={container} className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        {presets.map((preset) => (
          <Button
            key={preset.label}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={sending}
            onClick={() =>
              presetAction === "send"
                ? void send(preset.text)
                : setDraft(preset.text)
            }
          >
            {preset.label}
          </Button>
        ))}
      </div>
      {input === "text" ? (
        <Textarea
          {...fieldProps}
          className="field-sizing-content max-h-60 min-h-9 resize-none"
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : (
        <VoiceInputTextarea
          {...fieldProps}
          ref={textarea}
          className={VOICE_TEXTAREA_CLASS}
          onValueChange={setDraft}
          onVoiceInputActiveChange={(active) => {
            setIsListening(active);
            if (isListening && !active) textarea.current?.focus();
          }}
        />
      )}
      {error === null ? null : (
        <p className="text-xs text-destructive">{error}</p>
      )}
    </div>
  );
}

function EverythingPrompt({
  input,
  onStarted,
}: {
  input: "voice" | "listening";
  onStarted?: () => void;
}) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  return (
    <PromptBox
      placeholder="Report a bug, start something in a project or steer every thread…"
      presets={EVERYTHING_PRESETS}
      presetAction="fill"
      input={input}
      onSend={async (request) => {
        const threadId = await startEverything(sdk, request);
        toast("Manager is on it", {
          action: { label: "Open", onClick: () => navigate.toThread(threadId) },
        });
        onStarted?.();
      }}
    />
  );
}

const talkListeners = new Set<() => void>();
let isTalkOpen = false;

function setTalkOpen(next: boolean) {
  isTalkOpen = next;
  for (const listener of talkListeners) listener();
}

function subscribeToTalk(listener: () => void) {
  talkListeners.add(listener);
  return () => {
    talkListeners.delete(listener);
  };
}

function TalkDialog() {
  const open = useSyncExternalStore(subscribeToTalk, () => isTalkOpen);
  useEffect(() => {
    const openTalk = () => setTalkOpen(true);
    window.addEventListener(TALK_EVENT, openTalk);
    return () => window.removeEventListener(TALK_EVENT, openTalk);
  }, []);
  return (
    <Dialog open={open} onOpenChange={setTalkOpen}>
      <DialogContent className="sm:max-w-xl">
        <DialogTitle>Talk to Manager</DialogTitle>
        <DialogDescription>
          Stop the recording, check the text, then press Enter.
        </DialogDescription>
        <EverythingPrompt
          input="listening"
          onStarted={() => setTalkOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function ThreadCard({
  thread,
  output,
  urgency,
  sdk,
}: {
  thread: PluginSidebarThread;
  output: string | null | undefined;
  urgency: Urgency;
  sdk: PluginBrowserBbSdk;
}) {
  const navigate = useBbNavigate();
  const [expanded, setExpanded] = useState(false);
  const digest = output === undefined ? "Loading…" : digestOutput(output).text;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 items-baseline gap-1 text-left text-sm hover:underline"
          onClick={() => navigate.toThread(thread.id)}
        >
          {urgency === 3 ? null : (
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 text-xs",
                urgency === 1
                  ? "bg-destructive/15 text-destructive"
                  : "bg-primary/15 text-primary",
              )}
            >
              {URGENCY_LABELS[urgency]}
            </span>
          )}
          <span className="truncate font-medium">{thread.displayTitle}</span>
        </button>
        <ThreadActions thread={thread} />
      </div>
      {expanded && output ? (
        <div className="max-h-96 overflow-y-auto rounded-md bg-muted/40 p-2">
          <Markdown content={output} className="text-sm" />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {digest || "No reply yet."}
        </p>
      )}
      {output ? (
        <button
          type="button"
          className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setExpanded(!expanded)}
        >
          <Icon
            name={expanded ? "ChevronUp" : "ChevronDown"}
            className="size-3.5"
          />
          {expanded ? "Collapse" : "Full reply"}
        </button>
      ) : null}
      <PromptBox
        placeholder="Reply…"
        presets={QUICK_REPLIES}
        presetAction="send"
        input="text"
        onSend={(text) => sendText(sdk, thread.id, text)}
      />
    </li>
  );
}

function NudgeAllButton({
  sdk,
  threads,
  label,
}: {
  sdk: PluginBrowserBbSdk;
  threads: readonly PluginSidebarThread[];
  label: string;
}) {
  const [state, setState] = useState<"idle" | "confirm" | "sending">("idle");
  const [failed, setFailed] = useState(0);
  const nudgeAll = async () => {
    setState("sending");
    const results = await Promise.allSettled(
      threads.map((thread) => sendText(sdk, thread.id, NUDGE_TEXT)),
    );
    setFailed(results.filter((result) => result.status === "rejected").length);
    setState("idle");
  };
  return (
    <span className="ml-auto flex items-center gap-2 text-xs font-normal">
      {failed === 0 ? null : (
        <span className="text-destructive">{failed} failed</span>
      )}
      {state === "confirm" ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => setState("idle")}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => void nudgeAll()}
          >
            Nudge {threads.length} threads
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs"
          disabled={state === "sending" || threads.length === 0}
          onClick={() => setState("confirm")}
        >
          <Icon name="Play" className="size-3.5" />
          {state === "sending" ? "Nudging…" : label}
        </Button>
      )}
    </span>
  );
}

function ProjectHeading({
  project,
  count,
  children,
}: {
  project: PluginSidebarProject | undefined;
  count: number;
  children: ReactNode;
}) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-medium">
      <span style={{ color: project?.experimental_color }}>
        {project?.name ?? "Other"}
      </span>
      <span className="text-muted-foreground">{count}</span>
      {children}
    </h2>
  );
}

function ManagerPanel() {
  const sdk = useSdk();
  const { waiting, projects } = useWaitingThreads();
  const threads = useMemo(() => waiting.map(({ thread }) => thread), [waiting]);
  const outputs = useOutputs(sdk, threads);
  const groups = useMemo(
    () =>
      groupByProject(
        waiting.map(({ thread, indicator }) => {
          const output = outputOf(outputs, thread) ?? null;
          return {
            item: thread,
            projectId: thread.projectId,
            urgency: urgencyOf(indicator, digestOutput(output).asksQuestion),
            waitingSince: thread.latestAttentionAt,
          };
        }),
      ),
    [outputs, waiting],
  );
  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-3 overflow-y-auto p-4">
      <h1 className="flex items-center gap-2 text-lg font-medium">
        <Icon name="LayoutList" className="size-4" />
        Manager
        <span className="text-sm text-muted-foreground">
          {waiting.length} waiting on you
        </span>
        <NudgeAllButton sdk={sdk} threads={threads} label="Nudge all" />
      </h1>
      <section className="rounded-lg border border-border p-3">
        <EverythingPrompt input="voice" />
      </section>
      {waiting.length === 0 ? (
        <p className="text-sm text-muted-foreground">All caught up.</p>
      ) : (
        groups.map((group) => (
          <section key={group.projectId} className="flex flex-col gap-2">
            <ProjectHeading
              project={projects.find(
                (project) => project.id === group.projectId,
              )}
              count={group.entries.length}
            >
              <NudgeAllButton
                sdk={sdk}
                threads={group.entries.map((entry) => entry.item)}
                label="Nudge project"
              />
            </ProjectHeading>
            <ul className="flex flex-col gap-3">
              {group.entries.map(({ item: thread, urgency }) => (
                <ThreadCard
                  key={thread.id}
                  thread={thread}
                  output={outputOf(outputs, thread)}
                  urgency={urgency}
                  sdk={sdk}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function useManagerBadge(): ExperimentalBadge | null {
  const count = useWaitingThreads().waiting.length;
  return count === 0 ? null : { count, label: `${count} waiting on you` };
}

let navigateFromApp: BbNavigate | null = null;

function NavigateCapture() {
  const navigate = useBbNavigate();
  useEffect(() => {
    navigateFromApp = navigate;
    return () => {
      navigateFromApp = null;
    };
  }, [navigate]);
  return null;
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "manager",
    title: "Manager",
    icon: "LayoutList",
    path: MANAGER_PANEL_PATH,
    component: ManagerPanel,
    experimental_useBadge: useManagerBadge,
  });
  app.slots.experimental_appOverlay({
    id: "manager-navigate",
    component: NavigateCapture,
  });
  app.slots.experimental_appOverlay({ id: "talk", component: TalkDialog });
  app.commands.register({
    id: "talk",
    title: "Talk to Manager",
    defaultShortcut: { key: "j", mod: true, shift: true },
    run: () => setTalkOpen(true),
  });
  app.commands.register({
    id: "open",
    title: "Open Manager",
    defaultShortcut: { key: "j", mod: true },
    run: () => navigateFromApp?.toPluginPanel(MANAGER_PANEL_PATH),
  });
});
