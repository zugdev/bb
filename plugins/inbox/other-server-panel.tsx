import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  experimental_FollowUpComposer as FollowUpComposer,
  experimental_Icon as Icon,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  Markdown,
  useBbNavigate,
  type FollowUpRequest,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@bb/shared-ui/lib/utils";
import { Button } from "@/components/ui/button";
import {
  MAX_TIMELINE_PAGES,
  otherServersContract,
  type OtherServerStep,
  type OtherServerTimelineItem,
  type OtherServerTurn,
} from "./other-servers-contract";

export const OTHER_SERVER_PANEL_PATH = "other-server";
const RUNNING_REFRESH_MS = 5_000;
const IDLE_REFRESH_MS = 20_000;

interface RemoteThread {
  server: string;
  threadId: string;
}

export const otherServerSubPath = ({ server, threadId }: RemoteThread) =>
  `${threadId}/${server}`;

export function parseOtherServerSubPath(subPath: string): RemoteThread {
  const [threadId = "", ...server] = subPath.split("/").map(decodeURIComponent);
  return { threadId, server: server.join("/") };
}

export function useRefetchWhileVisible(
  refetch: () => Promise<void>,
  intervalMs: number,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refetch();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [enabled, intervalMs, refetch]);
}

const useTimeline = (thread: RemoteThread, pageCount: number) =>
  experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerTimeline",
    input: { ...thread, pageCount },
  });

export function useOtherServerPageTitle({ subPath }: PluginNavPanelProps) {
  const { data } = useTimeline(parseOtherServerSubPath(subPath), 1);
  const title = data?.timeline?.title;
  return title === undefined ? null : { title };
}

export function OtherServerHeader({ subPath }: PluginNavPanelProps) {
  const thread = parseOtherServerSubPath(subPath);
  const navigate = useBbNavigate();
  const { data } = useTimeline(thread, 1);
  const url = data?.timeline?.url;
  return url === undefined ? null : (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Open on ${thread.server}`}
      onClick={() => navigate.openUrl(url)}
    >
      <Icon name="ExternalLink" className="size-3.5" />
      <span className="hidden @min-[40rem]/page-header:inline">
        Open on {thread.server}
      </span>
    </Button>
  );
}

export function OtherServerPanel({ subPath }: PluginNavPanelProps) {
  return (
    <OtherServerThreadView
      key={subPath}
      thread={parseOtherServerSubPath(subPath)}
    />
  );
}

function OtherServerThreadView({ thread }: { thread: RemoteThread }) {
  const { server, threadId } = thread;
  const [pageCount, setPageCount] = useState(1);
  const { data, error, isFetching, refetch } = useTimeline(thread, pageCount);
  const [timeline, setTimeline] = useState(data?.timeline ?? null);
  if (data?.timeline && data.timeline !== timeline) setTimeline(data.timeline);
  const { mutate: sendMessage } = experimental_useRpcMutation({
    contract: otherServersContract,
    method: "sendToOtherServerThread",
  });
  const { mutate: markRead } = experimental_useRpcMutation({
    contract: otherServersContract,
    method: "markOtherServerThreadRead",
  });
  const isRunning = timeline?.isRunning ?? false;
  const isUnread = timeline?.isUnread ?? false;

  useRefetchWhileVisible(
    refetch,
    isRunning ? RUNNING_REFRESH_MS : IDLE_REFRESH_MS,
  );
  useEffect(() => {
    if (isUnread) markRead({ server, threadId }).catch(() => {});
  }, [isUnread, markRead, server, threadId]);

  const send = async (request: FollowUpRequest) => {
    try {
      if (request.pluginSubmission !== undefined) {
        throw new Error(`Only a plain message can go to ${server}`);
      }
      const { error: failure } = await sendMessage({
        server,
        threadId,
        text: request.input
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n\n"),
        mode: request.mode,
        ...(request.sendAt === undefined ? {} : { sendAt: request.sendAt }),
      });
      if (failure !== null) throw new Error(failure);
    } catch (sendError) {
      toast.error(`Couldn't send to ${server}`, {
        description:
          sendError instanceof Error ? sendError.message : String(sendError),
      });
      throw sendError;
    }
    await refetch();
  };

  const failure = data?.error ?? error?.message;
  if (timeline === null) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        {failure ?? "Loading…"}
      </p>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto">
        <div className="mx-auto mb-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
          {timeline.hasEarlierItems && pageCount < MAX_TIMELINE_PAGES ? (
            <Button
              variant="ghost"
              size="sm"
              className="self-center"
              disabled={isFetching}
              onClick={() => setPageCount(pageCount + 1)}
            >
              Show earlier messages
            </Button>
          ) : null}
          <TimelineItems thread={thread} items={timeline.items} />
          {isRunning ? (
            <p role="status" className="text-sm text-muted-foreground">
              Working…
            </p>
          ) : null}
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 pb-4">
        {failure ? (
          <p role="alert" className="text-sm text-destructive-text">
            {failure}
          </p>
        ) : null}
        {timeline.isWaitingForAnswer ? (
          <p className="text-sm text-muted-foreground">
            This thread asked a question. Open it on {server} to answer.
          </p>
        ) : null}
        {timeline.queuedMessageCount > 0 ? (
          <p className="text-sm text-muted-foreground">
            Waiting to send: {timeline.queuedMessageCount}
          </p>
        ) : null}
        <FollowUpComposer
          threadIds={[threadId]}
          projectId={null}
          environmentId={null}
          providerId={null}
          draftKey={`${OTHER_SERVER_PANEL_PATH}/${otherServerSubPath(thread)}`}
          placeholder={`Reply on ${server}`}
          submitLabel={`Send to ${server} (Enter)`}
          steerable={isRunning}
          onSubmit={send}
        />
      </div>
    </div>
  );
}

function TimelineItems({
  thread,
  items,
  stepsOpen = false,
}: {
  thread: RemoteThread;
  items: readonly OtherServerTimelineItem[];
  stepsOpen?: boolean;
}) {
  return items.map((item) => {
    switch (item.kind) {
      case "message":
        return <Message key={item.id} {...item} />;
      case "error":
        return (
          <p
            key={item.id}
            className="whitespace-pre-wrap break-words text-sm text-destructive-text"
          >
            {item.text}
          </p>
        );
      case "steps":
        return stepsOpen || item.steps.length === 1 ? (
          <StepList key={item.id} steps={item.steps} />
        ) : (
          <Disclosure key={item.id} label={describeSteps(item.steps)}>
            <StepList steps={item.steps} />
          </Disclosure>
        );
      case "turn":
        return (
          <Disclosure key={item.id} label={countSteps(item.stepCount)}>
            <TurnItems thread={thread} turn={item.turn} />
          </Disclosure>
        );
    }
  });
}

function Message({
  role,
  text,
  attachmentCount,
}: Extract<OtherServerTimelineItem, { kind: "message" }>) {
  const attachments =
    attachmentCount === 0 ? null : (
      <p className="text-sm text-muted-foreground">
        {attachmentCount === 1
          ? "1 attachment"
          : `${attachmentCount} attachments`}
      </p>
    );
  if (role === "assistant") {
    return (
      <div className="min-w-0">
        <Markdown content={text} />
        {attachments}
      </div>
    );
  }
  return (
    <div className="ml-auto w-fit max-w-[70%] rounded-xl border border-border-seam bg-surface-recessed px-4 py-2.5 text-sm leading-relaxed">
      <p className="whitespace-pre-wrap break-words">{text}</p>
      {attachments}
    </div>
  );
}

function Disclosure({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        className="flex w-fit max-w-full items-center gap-1 rounded-md text-left text-sm text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(!open)}
      >
        <span className="truncate">{label}</span>
        <Icon
          name={open ? "ChevronDown" : "ChevronRight"}
          className="size-3.5 shrink-0"
        />
      </button>
      {open ? (
        <div className="flex min-w-0 flex-col gap-3 border-l border-border-seam pl-3">
          {children}
        </div>
      ) : null}
    </div>
  );
}

const countSteps = (count: number) =>
  count === 1 ? "1 step" : `${count} steps`;

const describeStep = ({ label, detail }: OtherServerStep) =>
  detail === null ? label : `${label} ${detail}`;

function describeSteps(steps: readonly OtherServerStep[]): string {
  const running = steps.filter((step) => step.state === "running").at(-1);
  return running === undefined
    ? countSteps(steps.length)
    : describeStep(running);
}

function StepList({ steps }: { steps: readonly OtherServerStep[] }) {
  return (
    <ul className="flex min-w-0 flex-col gap-1 text-sm text-muted-foreground">
      {steps.map((step) => (
        <li
          key={step.id}
          title={describeStep(step)}
          className={cn(
            "truncate",
            step.state === "failed" && "text-destructive-text",
          )}
        >
          {step.label}
          {step.detail === null ? null : (
            <span className="ml-1.5 font-mono text-xs">{step.detail}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function TurnItems({
  thread,
  turn,
}: {
  thread: RemoteThread;
  turn: OtherServerTurn;
}) {
  const { data, error } = experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerTurnItems",
    input: { ...thread, turn },
  });
  const failure = data?.error ?? error?.message;
  if (data === undefined || failure) {
    return (
      <p className="text-sm text-muted-foreground">{failure ?? "Loading…"}</p>
    );
  }
  return <TimelineItems thread={thread} items={data.items} stepsOpen />;
}
