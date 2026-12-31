import { experimental_threadDisplayTitle } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type {
  OtherServerMessage,
  OtherServerStep,
  OtherServerTimeline,
  OtherServerTimelineItem,
  OtherServerTurn,
} from "./other-servers-contract";
import {
  describeServerFailure,
  isRunning,
  isUnread,
  otherServerThreadUrl,
  postToServer,
  requestDeadline,
  requestServer,
  type OtherServer,
  type ReachableServer,
} from "./other-servers";

const remoteThreadSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string().nullable(),
  titleFallback: z.string().nullable(),
  runtime: z.object({ displayStatus: z.string() }),
  lastReadAt: z.number().nullable(),
  latestAttentionAt: z.number(),
  archivedAt: z.number().nullable(),
  queuedMessageCount: z.number().default(0),
});

const remoteInteractionsSchema = z.array(z.object({ status: z.string() }));

const optionalText = z.string().nullish();

const remoteRowSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("conversation"),
    id: z.string(),
    role: z.enum(["user", "assistant"]),
    text: z.string(),
    attachments: z
      .object({
        imageUrls: z.array(z.string()),
        localImagePaths: z.array(z.string()),
        localFiles: z.number(),
      })
      .nullable(),
  }),
  z.object({
    kind: z.literal("turn"),
    id: z.string(),
    turnId: z.string(),
    sourceSeqStart: z.number(),
    sourceSeqEnd: z.number(),
    summaryCount: z.number(),
  }),
  z.object({
    kind: z.literal("system"),
    id: z.string(),
    systemKind: z.string(),
    title: z.string(),
    detail: z.string().nullable(),
    status: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("work"),
    id: z.string(),
    workKind: z.string(),
    status: z.string(),
    presentation: z
      .object({
        label: z.object({ pending: z.string(), completed: z.string() }),
        title: z.string().optional(),
      })
      .optional(),
    title: optionalText,
    description: optionalText,
    command: optionalText,
    query: optionalText,
    path: optionalText,
    url: optionalText,
    toolName: optionalText,
  }),
]);

type RemoteRow = z.infer<typeof remoteRowSchema>;
type RemoteWorkRow = Extract<RemoteRow, { kind: "work" }>;

const remoteTimelineSchema = z.object({
  rows: z.array(remoteRowSchema),
  timelinePage: z.object({
    olderCursor: z
      .object({ anchorSeq: z.number(), anchorId: z.string() })
      .nullable(),
  }),
});

const remoteTurnSchema = z.object({
  rows: z.array(remoteRowSchema),
  olderCursor: z.string().nullish(),
});

export const remoteThreadPath = (threadId: string) =>
  `/threads/${encodeURIComponent(threadId)}`;

function stepState(status: string | null): OtherServerStep["state"] {
  if (status === "pending") return "running";
  return status === "error" ? "failed" : "done";
}

function describeWork(row: RemoteWorkRow): {
  label: string;
  detail: string | null;
} {
  if (row.presentation !== undefined) {
    const { label, title } = row.presentation;
    return {
      label: row.status === "pending" ? label.pending : label.completed,
      detail: title ?? null,
    };
  }
  return {
    label: row.workKind.replaceAll("-", " "),
    detail:
      row.title ??
      row.description ??
      row.command ??
      row.query ??
      row.path ??
      row.url ??
      row.toolName ??
      null,
  };
}

function toStep(
  row: Extract<RemoteRow, { kind: "system" | "work" }>,
): OtherServerStep {
  const { label, detail } =
    row.kind === "work"
      ? describeWork(row)
      : { label: row.title, detail: null };
  return {
    id: row.id,
    label,
    detail: detail?.split("\n", 1)[0] ?? null,
    state: stepState(row.status),
  };
}

function toTimelineItems(
  rows: readonly RemoteRow[],
): OtherServerTimelineItem[] {
  const items: OtherServerTimelineItem[] = [];
  for (const row of rows) {
    if (row.kind === "conversation") {
      const { id, role, text, attachments } = row;
      items.push({
        kind: "message",
        id,
        role,
        text,
        images:
          attachments === null
            ? []
            : [...attachments.imageUrls, ...attachments.localImagePaths],
        fileCount: attachments?.localFiles ?? 0,
      });
    } else if (row.kind === "turn") {
      const { id, turnId, sourceSeqStart, sourceSeqEnd, summaryCount } = row;
      items.push({
        kind: "turn",
        id,
        stepCount: summaryCount,
        turn: { turnId, sourceSeqStart, sourceSeqEnd },
      });
    } else if (row.kind === "system" && row.systemKind === "error") {
      const text = [row.title, row.detail].filter(Boolean).join("\n");
      items.push({ kind: "error", id: row.id, text });
    } else {
      const previous = items.at(-1);
      if (previous?.kind === "steps") previous.steps.push(toStep(row));
      else items.push({ kind: "steps", id: row.id, steps: [toStep(row)] });
    }
  }
  return items;
}

async function readTimelineRows(
  server: ReachableServer,
  threadPath: string,
  pageCount: number,
  signal: AbortSignal,
) {
  const rows: RemoteRow[] = [];
  let query = new URLSearchParams({ deferContent: "true" });
  for (let page = 1; ; page += 1) {
    const response = await requestServer(
      server,
      `${threadPath}/timeline?${query}`,
      signal,
    );
    const timeline = remoteTimelineSchema.parse(await response.json());
    const { olderCursor } = timeline.timelinePage;
    rows.unshift(...timeline.rows);
    if (olderCursor === null || page === pageCount) {
      return { rows, hasEarlierItems: olderCursor !== null };
    }
    query = new URLSearchParams({
      deferContent: "true",
      beforeAnchorSeq: String(olderCursor.anchorSeq),
      beforeAnchorId: olderCursor.anchorId,
    });
  }
}

export async function readOtherServerTimeline(
  server: OtherServer,
  threadId: string,
  pageCount: number,
): Promise<{ error: string | null; timeline: OtherServerTimeline | null }> {
  if (server.error !== null) return { error: server.error, timeline: null };
  const threadPath = remoteThreadPath(threadId);
  const signal = requestDeadline();
  try {
    const [threadResponse, interactionsResponse, { rows, hasEarlierItems }] =
      await Promise.all([
        requestServer(server, threadPath, signal),
        requestServer(server, `${threadPath}/interactions`, signal),
        readTimelineRows(server, threadPath, pageCount, signal),
      ]);
    const thread = remoteThreadSchema.parse(await threadResponse.json());
    const interactions = remoteInteractionsSchema.parse(
      await interactionsResponse.json(),
    );
    return {
      error: null,
      timeline: {
        title: experimental_threadDisplayTitle(thread),
        url: otherServerThreadUrl(server, thread),
        isRunning: isRunning(thread),
        isUnread: isUnread(thread),
        isWaitingForAnswer: interactions.some(
          ({ status }) => status === "pending",
        ),
        isArchived: thread.archivedAt !== null,
        queuedMessageCount: thread.queuedMessageCount,
        hasEarlierItems,
        items: toTimelineItems(rows),
      },
    };
  } catch (error) {
    return { error: describeServerFailure(error), timeline: null };
  }
}

export async function readOtherServerTurnItems(
  server: OtherServer,
  threadId: string,
  turn: OtherServerTurn,
): Promise<{ error: string | null; items: OtherServerTimelineItem[] }> {
  if (server.error !== null) return { error: server.error, items: [] };
  const signal = requestDeadline();
  const query = new URLSearchParams({
    deferContent: "true",
    turnId: turn.turnId,
    sourceSeqStart: String(turn.sourceSeqStart),
    sourceSeqEnd: String(turn.sourceSeqEnd),
  });
  const rows: RemoteRow[] = [];
  try {
    for (;;) {
      const response = await requestServer(
        server,
        `${remoteThreadPath(threadId)}/timeline/turn-summary-details?${query}`,
        signal,
      );
      const page = remoteTurnSchema.parse(await response.json());
      rows.unshift(...page.rows);
      if (!page.olderCursor)
        return { error: null, items: toTimelineItems(rows) };
      query.set("beforeCursor", page.olderCursor);
    }
  } catch (error) {
    return { error: describeServerFailure(error), items: [] };
  }
}

async function postToThread(
  server: OtherServer,
  threadId: string,
  action: "read" | "send" | "archive-all" | "unarchive",
  body?: Record<string, unknown>,
): Promise<{ error: string | null }> {
  if (server.error !== null) return { error: server.error };
  try {
    await postToServer(server, `${remoteThreadPath(threadId)}/${action}`, body);
    return { error: null };
  } catch (error) {
    return { error: describeServerFailure(error) };
  }
}

export const sendToOtherServerThread = (
  server: OtherServer,
  { threadId, text, ...options }: OtherServerMessage,
) =>
  postToThread(server, threadId, "send", {
    input: [{ type: "text", text, mentions: [] }],
    ...options,
  });

export const markOtherServerThreadRead = (
  server: OtherServer,
  threadId: string,
) => postToThread(server, threadId, "read");

export const setOtherServerThreadArchived = (
  server: OtherServer,
  threadId: string,
  archived: boolean,
) => postToThread(server, threadId, archived ? "archive-all" : "unarchive");
