import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const otherServerThreadSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  arrivedAt: z.number(),
  dot: z.enum(["working", "done", "waiting", "failed"]).nullable(),
});

const otherServerThreadsSchema = z.object({
  error: z.string().nullable(),
  readAt: z.number(),
  threads: z.array(otherServerThreadSchema),
});

const remoteThreadInputSchema = z
  .object({ server: z.string(), threadId: z.string().min(1) })
  .strict();

const otherServerTurnSchema = z.object({
  turnId: z.string(),
  sourceSeqStart: z.number(),
  sourceSeqEnd: z.number(),
});

const otherServerStepSchema = z.object({
  id: z.string(),
  label: z.string(),
  detail: z.string().nullable(),
  state: z.enum(["running", "done", "failed"]),
});

const otherServerTimelineItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("message"),
    id: z.string(),
    role: z.enum(["user", "assistant"]),
    text: z.string(),
    attachmentCount: z.number(),
  }),
  z.object({ kind: z.literal("error"), id: z.string(), text: z.string() }),
  z.object({
    kind: z.literal("steps"),
    id: z.string(),
    steps: z.array(otherServerStepSchema),
  }),
  z.object({
    kind: z.literal("turn"),
    id: z.string(),
    stepCount: z.number(),
    turn: otherServerTurnSchema,
  }),
]);

const otherServerTimelineSchema = z.object({
  title: z.string(),
  url: z.string(),
  isRunning: z.boolean(),
  isUnread: z.boolean(),
  isWaitingForAnswer: z.boolean(),
  queuedMessageCount: z.number(),
  hasEarlierItems: z.boolean(),
  items: z.array(otherServerTimelineItemSchema),
});

const otherServerMessageSchema = remoteThreadInputSchema.extend({
  text: z.string().min(1),
  mode: z.enum(["queue-if-active", "steer-if-active"]),
  sendAt: z.number().optional(),
});

const failureSchema = z.object({ error: z.string().nullable() });

export const MAX_TIMELINE_PAGES = 50;
export const OTHER_SERVER_THREADS_TAG = "other-server-threads";

export type OtherServerThread = z.infer<typeof otherServerThreadSchema>;
export type OtherServerThreads = z.infer<typeof otherServerThreadsSchema>;
export type OtherServerTurn = z.infer<typeof otherServerTurnSchema>;
export type OtherServerStep = z.infer<typeof otherServerStepSchema>;
export type OtherServerTimelineItem = z.infer<
  typeof otherServerTimelineItemSchema
>;
export type OtherServerTimeline = z.infer<typeof otherServerTimelineSchema>;
export type OtherServerMessage = Omit<
  z.infer<typeof otherServerMessageSchema>,
  "server"
>;

export const otherServersContract = defineRpcContract({
  otherServerNames: { input: z.null(), output: z.array(z.string()) },
  otherServerThreads: {
    input: z.object({ server: z.string() }).strict(),
    output: otherServerThreadsSchema,
    tags: () => [OTHER_SERVER_THREADS_TAG],
  },
  otherServerTimeline: {
    input: remoteThreadInputSchema.extend({
      pageCount: z.number().int().min(1).max(MAX_TIMELINE_PAGES),
    }),
    output: failureSchema.extend({
      timeline: otherServerTimelineSchema.nullable(),
    }),
  },
  otherServerTurnItems: {
    input: remoteThreadInputSchema.extend({ turn: otherServerTurnSchema }),
    output: failureSchema.extend({
      items: z.array(otherServerTimelineItemSchema),
    }),
  },
  sendToOtherServerThread: {
    input: otherServerMessageSchema,
    output: failureSchema,
  },
  markOtherServerThreadRead: {
    input: remoteThreadInputSchema,
    output: failureSchema,
  },
});
