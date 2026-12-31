import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  experimental_Icon as Icon,
  experimental_ImageLightbox as ImageLightbox,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  Markdown,
  useBbNavigate,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@bb/shared-ui/lib/utils";
import { Button } from "@/components/ui/button";
import {
  ModelPickers,
  modelChoiceInput,
  OtherServerComposer,
  useOtherServerExecution,
  type ModelChoice,
  type OtherServerDraft,
} from "./other-server-composer";
import { OtherServerNewThread } from "./other-server-new-thread";
import { pageFence, splitMessage } from "./other-server-message";
import {
  NEW_THREAD_ID,
  otherServerImageUrl,
  parseOtherServerSubPath,
  type RemoteThread,
} from "./other-server-route";
import {
  MAX_TIMELINE_PAGES,
  otherServersContract,
  type OtherServerPreviewFile,
  type OtherServerStep,
  type OtherServerTimelineItem,
  type OtherServerTurn,
} from "./other-servers-contract";

const RUNNING_REFRESH_MS = 5_000;
const IDLE_REFRESH_MS = 20_000;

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

export function useSetArchived() {
  const { mutate, isPending } = experimental_useRpcMutation({
    contract: otherServersContract,
    method: "setOtherServerThreadArchived",
    optimistic: ({ server, threadId, archived }, cache) =>
      cache.update(
        "otherServerThreads",
        { server, archived: !archived },
        (current) => ({
          ...current,
          threads: current.threads.filter(({ id }) => id !== threadId),
        }),
      ),
  });
  const setArchived = async (thread: RemoteThread, archived: boolean) => {
    try {
      const { error } = await mutate({ ...thread, archived });
      if (error !== null) throw new Error(error);
    } catch (error) {
      const action = archived ? "archive" : "unarchive";
      toast.error(`Couldn't ${action} on ${thread.server}`, {
        description: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (archived) {
      toast("Thread archived", {
        action: {
          label: "Undo",
          onClick: () => void setArchived(thread, false),
        },
      });
    }
  };
  return { setArchived, isPending };
}

const useTimeline = (thread: RemoteThread, pageCount: number) =>
  experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerTimeline",
    input: { ...thread, pageCount },
    enabled: thread.threadId !== NEW_THREAD_ID,
  });

export function useOtherServerPageTitle({ subPath }: PluginNavPanelProps) {
  const thread = parseOtherServerSubPath(subPath);
  const { data } = useTimeline(thread, 1);
  if (thread.threadId === NEW_THREAD_ID) {
    return { title: `New thread on ${thread.server}` };
  }
  const title = data?.timeline?.title;
  return title === undefined ? null : { title };
}

export function OtherServerHeader({ subPath }: PluginNavPanelProps) {
  const thread = parseOtherServerSubPath(subPath);
  const navigate = useBbNavigate();
  const { data } = useTimeline(thread, 1);
  const { setArchived, isPending } = useSetArchived();
  const timeline = data?.timeline ?? null;
  if (timeline === null) return null;
  const { url, isArchived } = timeline;
  return (
    <>
      <HeaderButton
        icon={isArchived ? "ArchiveRestore" : "Archive"}
        label={isArchived ? "Unarchive" : "Archive"}
        disabled={isPending}
        onClick={() => void setArchived(thread, !isArchived)}
      />
      <HeaderButton
        icon="ExternalLink"
        label={`Open on ${thread.server}`}
        onClick={() => navigate.openUrl(url)}
      />
    </>
  );
}

function HeaderButton({
  icon,
  label,
  disabled = false,
  onClick,
}: {
  icon: string;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} className="size-3.5" />
      <span className="hidden @min-[40rem]/page-header:inline">{label}</span>
    </Button>
  );
}

export function OtherServerPanel({ subPath }: PluginNavPanelProps) {
  const thread = parseOtherServerSubPath(subPath);
  return thread.threadId === NEW_THREAD_ID ? (
    <OtherServerNewThread key={subPath} server={thread.server} />
  ) : (
    <OtherServerThreadView key={subPath} thread={thread} />
  );
}

function OtherServerThreadView({ thread }: { thread: RemoteThread }) {
  const { server, threadId } = thread;
  const [pageCount, setPageCount] = useState(1);
  const { data, error, isFetching, refetch } = useTimeline(thread, pageCount);
  const [timeline, setTimeline] = useState(data?.timeline ?? null);
  if (data?.timeline && data.timeline !== timeline) setTimeline(data.timeline);
  const { mutate: markRead } = experimental_useRpcMutation({
    contract: otherServersContract,
    method: "markOtherServerThreadRead",
  });
  const { setArchived, isPending: isArchiving } = useSetArchived();
  const isRunning = timeline?.isRunning ?? false;
  const isUnread = timeline?.isUnread ?? false;

  useRefetchWhileVisible(
    refetch,
    isRunning ? RUNNING_REFRESH_MS : IDLE_REFRESH_MS,
  );
  useEffect(() => {
    if (isUnread) markRead({ server, threadId }).catch(() => {});
  }, [isUnread, markRead, server, threadId]);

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
        {timeline.isArchived ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border-seam px-4 py-2 text-sm text-muted-foreground">
            This thread is archived
            <Button
              variant="outline"
              size="sm"
              disabled={isArchiving}
              onClick={() => void setArchived(thread, false)}
            >
              Unarchive to reply
            </Button>
          </div>
        ) : (
          <ReplyBox thread={thread} isRunning={isRunning} onSent={refetch} />
        )}
      </div>
    </div>
  );
}

function ReplyBox({
  thread,
  isRunning,
  onSent,
}: {
  thread: RemoteThread;
  isRunning: boolean;
  onSent: () => Promise<void>;
}) {
  const { server, threadId } = thread;
  const { execution, failure } = useOtherServerExecution(server, {
    kind: "thread",
    threadId,
  });
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const { mutate: sendMessage } = experimental_useRpcMutation({
    contract: otherServersContract,
    method: "sendToOtherServerThread",
  });
  const send = async ({ text, mode, schedule }: OtherServerDraft) => {
    const { error } = await sendMessage({
      server,
      threadId,
      text,
      mode,
      ...schedule,
      ...modelChoiceInput(choice),
    });
    if (error === null) await onSent();
    return error;
  };
  return (
    <>
      {failure === null ? null : (
        <p className="text-sm text-muted-foreground">
          Couldn't list the models: {failure}
        </p>
      )}
      <OtherServerComposer
        thread={thread}
        placeholder={`Reply on ${server}`}
        submitLabel={`Send to ${server} (Enter)`}
        steerable={isRunning}
        executionControls={
          execution === null ? null : (
            <ModelPickers
              execution={execution}
              choice={choice}
              onChange={setChoice}
            />
          )
        }
        onSend={send}
      />
    </>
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
        return <Message key={item.id} thread={thread} {...item} />;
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
  thread,
  id,
  role,
  text,
  images,
  fileCount,
}: { thread: RemoteThread } & Extract<
  OtherServerTimelineItem,
  { kind: "message" }
>) {
  const attachments = (
    <>
      <AttachedImages thread={thread} images={images} />
      {fileCount === 0 ? null : (
        <p className="text-sm text-muted-foreground">
          {fileCount === 1 ? "1 file" : `${fileCount} files`}
        </p>
      )}
    </>
  );
  if (role === "assistant") {
    return (
      <div className="min-w-0">
        <MessageBody thread={thread} messageId={id} text={text} />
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

function AttachedImages({
  thread,
  images,
}: {
  thread: RemoteThread;
  images: readonly string[];
}) {
  const [openSrc, setOpenSrc] = useState<string | null>(null);
  if (images.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 py-1">
      {images.map((image, index) => {
        const src = /^(?:https?|data):/i.test(image)
          ? image
          : otherServerImageUrl(thread, image);
        return (
          <button
            key={image}
            type="button"
            aria-label={`Open image ${index + 1}`}
            className="cursor-pointer overflow-hidden rounded-md border border-border-seam"
            onClick={() => setOpenSrc(src)}
          >
            <img
              src={src}
              alt={`Attachment ${index + 1}`}
              className="h-20 w-auto max-w-36 object-cover"
              loading="lazy"
              decoding="async"
            />
          </button>
        );
      })}
      <ImageLightbox
        title="Attached image"
        imageAlt="Attached image"
        imageSrc={openSrc}
        onClose={() => setOpenSrc(null)}
      />
    </div>
  );
}

function MessageBody({
  thread,
  messageId,
  text,
}: {
  thread: RemoteThread;
  messageId: string;
  text: string;
}) {
  const { server, threadId } = thread;
  const parts = useMemo(
    () => splitMessage(text, { server, threadId }),
    [server, text, threadId],
  );
  return parts.map((part, index) => {
    const partId = `${server}:${messageId}:${index}`;
    switch (part.kind) {
      case "markdown":
        return <Markdown key={partId} content={part.text} />;
      case "page":
        return (
          <InlinePage
            key={partId}
            id={partId}
            threadId={threadId}
            fence={part.text}
          />
        );
      case "preview":
        return (
          <FilePreview
            key={partId}
            id={partId}
            thread={thread}
            file={part.preview}
          />
        );
    }
  });
}

function InlinePage({
  id,
  threadId,
  fence,
}: {
  id: string;
  threadId: string;
  fence: string;
}) {
  return (
    <Markdown
      content={fence}
      experimental_message={{ id, threadId, turnId: null, projectId: null }}
    />
  );
}

function FilePreview({
  id,
  thread,
  file,
}: {
  id: string;
  thread: RemoteThread;
  file: OtherServerPreviewFile;
}) {
  const { data, error } = experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerPreview",
    input: { ...thread, ...file },
  });
  const preview = data?.preview ?? null;
  if (preview === null) {
    const failure = data?.error ?? error?.message;
    return (
      <p className="my-2 text-sm text-muted-foreground">
        {failure === undefined
          ? `Loading ${file.file}…`
          : `Couldn't load ${file.file}: ${failure}`}
      </p>
    );
  }
  return preview.kind === "html" ? (
    <InlinePage
      id={id}
      threadId={thread.threadId}
      fence={pageFence(preview.content)}
    />
  ) : (
    <div className="my-2 rounded-lg border border-border px-4 py-3">
      <Markdown content={preview.content} />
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
