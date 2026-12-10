import { useEffect, useMemo, useState } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_resolveThreadStatus,
  experimental_useSidebarThreads,
  useBbNavigate,
  type BbNavigate,
  useSdk,
  experimental_useThreadActions,
  Markdown,
  type ExperimentalBadge,
  type PluginThreadActionTarget,
  type PluginBrowserBbSdk,
  type PluginSidebarProject,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@bb/shared-ui/button";
import { Textarea } from "@bb/shared-ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { digestOutput } from "./digest";

const MANAGER_PANEL_PATH = "manager";

const NUDGE_TEXT =
  "I'm not around, so keep this moving without me. If you asked me something, pick the option you'd recommend and go. If that choice is destructive, outward facing or really mine to make, leave it and work on what doesn't depend on it: research the open questions, verify what you built, review your diff, add tests or tighten the plan. Only stop when nothing useful is left, and then tell me the blocker in one line.";

function sendText(sdk: PluginBrowserBbSdk, threadId: string, text: string) {
  return sdk.threads.send({
    threadId,
    input: [{ type: "text", text, mentions: [] }],
    mode: "auto",
  });
}

const QUICK_REPLIES = [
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

function needsYou(thread: PluginSidebarThread, now: number): boolean {
  if (
    thread.parentThreadId !== null ||
    thread.archivedAt !== null ||
    thread.isHidden ||
    (thread.experimental_snoozedUntil ?? 0) > now
  ) {
    return false;
  }
  const status = experimental_resolveThreadStatus({
    thread,
    hiddenThreads: [],
    hasUnsubmittedDraft: false,
    rowStatus: null,
  });
  return !status.isWorking;
}

function useWaitingThreads() {
  const { threads, projects } = experimental_useSidebarThreads();
  const [now] = useState(Date.now);
  const waiting = useMemo(() => {
    return threads
      .filter((thread) => needsYou(thread, now))
      .sort((a, b) => b.latestAttentionAt - a.latestAttentionAt);
  }, [now, threads]);
  return { waiting, projects };
}

function useDigest(sdk: PluginBrowserBbSdk, thread: PluginSidebarThread) {
  const [output, setOutput] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    sdk.threads
      .output({ threadId: thread.id, signal: controller.signal })
      .then((result) => setOutput(result.output))
      .catch(() => setOutput(null));
    return () => controller.abort();
  }, [sdk, thread.id, thread.latestAttentionAt]);
  return output;
}

function actionTarget(thread: PluginSidebarThread): PluginThreadActionTarget {
  return {
    id: thread.id,
    projectId: thread.projectId,
    parentThreadId: thread.parentThreadId,
    parentNotifications: thread.parentNotifications,
    archivedAt: thread.archivedAt,
    pinnedAt: thread.pinnedAt,
    sectionId: thread.sectionId,
    isUnread: thread.isUnread,
    status: thread.status,
    environment:
      thread.environment?.id == null
        ? null
        : { id: thread.environment.id, path: thread.environment.path },
  };
}

const ACTION_BUTTON_CLASS = "h-7 gap-1.5 px-2 text-xs";

function ThreadActions({ thread }: { thread: PluginSidebarThread }) {
  const navigate = useBbNavigate();
  const target = useMemo(() => actionTarget(thread), [thread]);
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

function ThreadCard({
  thread,
  project,
  sdk,
}: {
  thread: PluginSidebarThread;
  project: PluginSidebarProject | undefined;
  sdk: PluginBrowserBbSdk;
}) {
  const navigate = useBbNavigate();
  const output = useDigest(sdk, thread);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (text: string) => {
    if (text.trim() === "" || sending) return;
    setSending(true);
    setError(null);
    try {
      await sendText(sdk, thread.id, text);
      setDraft("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  };

  const digest = output === undefined ? "Loading…" : digestOutput(output);
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 items-baseline gap-1 text-left text-sm hover:underline"
          onClick={() => navigate.toThread(thread.id)}
        >
          {project === undefined ? null : (
            <span
              className="max-w-40 shrink-0 truncate"
              style={{ color: project.experimental_color }}
            >
              {project.name} /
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
      <div className="flex flex-wrap gap-1">
        {QUICK_REPLIES.map((reply) => (
          <Button
            key={reply.label}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={sending}
            onClick={() => void send(reply.text)}
          >
            {reply.label}
          </Button>
        ))}
      </div>
      <Textarea
        rows={1}
        className="min-h-9 resize-none"
        value={draft}
        placeholder="Reply…"
        disabled={sending}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey) return;
          event.preventDefault();
          void send(draft);
        }}
      />
      {error === null ? null : (
        <p className="text-xs text-destructive">{error}</p>
      )}
    </li>
  );
}

function NudgeAllButton({
  sdk,
  threads,
}: {
  sdk: PluginBrowserBbSdk;
  threads: readonly PluginSidebarThread[];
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
          {state === "sending" ? "Nudging…" : "Nudge all"}
        </Button>
      )}
    </span>
  );
}

function ManagerPanel() {
  const sdk = useSdk();
  const { waiting, projects } = useWaitingThreads();
  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-3 overflow-y-auto p-4">
      <h1 className="flex items-center gap-2 text-lg font-medium">
        <Icon name="LayoutList" className="size-4" />
        Manager
        <span className="text-sm text-muted-foreground">
          {waiting.length} waiting on you
        </span>
        <NudgeAllButton sdk={sdk} threads={waiting} />
      </h1>
      {waiting.length === 0 ? (
        <p className="text-sm text-muted-foreground">All caught up.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {waiting.map((thread) => (
            <ThreadCard
              key={thread.id}
              thread={thread}
              project={projects.find((p) => p.id === thread.projectId)}
              sdk={sdk}
            />
          ))}
        </ul>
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
  app.commands.register({
    id: "open",
    title: "Open Manager",
    defaultShortcut: { key: "j", mod: true },
    run: () => navigateFromApp?.toPluginPanel(MANAGER_PANEL_PATH),
  });
});
