import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const otherServerThreadSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  timestamp: z.number(),
  dot: z.enum(["working", "done", "waiting", "failed"]).nullable(),
});

const otherServerThreadsSchema = z.object({
  error: z.string().nullable(),
  needsPairingCode: z.boolean(),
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
    images: z.array(z.string()),
    fileCount: z.number(),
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
  isArchived: z.boolean(),
  queuedMessageCount: z.number(),
  hasEarlierItems: z.boolean(),
  items: z.array(otherServerTimelineItemSchema),
});

const modelChoiceSchema = z.object({
  model: z.string().optional(),
  reasoningLevel: z.string().optional(),
});

const otherServerMessageSchema = remoteThreadInputSchema.extend({
  text: z.string().min(1),
  mode: z.enum(["queue-if-active", "steer-if-active"]),
  sendAt: z.number().optional(),
  ...modelChoiceSchema.shape,
});

const otherServerNewThreadSchema = z
  .object({
    server: z.string(),
    projectId: z.string().min(1),
    text: z.string().min(1),
    sendAt: z.number().optional(),
    providerId: z.string().optional(),
    ...modelChoiceSchema.shape,
  })
  .strict();

const executionTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("thread"), threadId: z.string().min(1) }),
  z.object({
    kind: z.literal("project"),
    projectId: z.string().min(1),
    providerId: z.string().nullable(),
  }),
]);

const otherServerModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  reasoningLevels: z.array(z.object({ id: z.string(), label: z.string() })),
  defaultReasoningLevel: z.string().nullable(),
});

const otherServerExecutionSchema = z.object({
  providers: z.array(z.object({ id: z.string(), name: z.string() })),
  providerId: z.string().nullable(),
  model: z.string().nullable(),
  reasoningLevel: z.string().nullable(),
  models: z.array(otherServerModelSchema),
  modelError: z.string().nullable(),
});

const otherServerProjectSchema = z.object({ id: z.string(), name: z.string() });

const otherServerPreviewFileSchema = z.object({
  file: z.string().min(1),
  source: z.enum(["workspace", "thread-storage"]),
});

const otherServerPreviewSchema = z.object({
  kind: z.enum(["html", "markdown"]),
  content: z.string(),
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
export type OtherServerNewThread = Omit<
  z.infer<typeof otherServerNewThreadSchema>,
  "server"
>;
export type OtherServerExecutionTarget = z.infer<typeof executionTargetSchema>;
export type OtherServerModel = z.infer<typeof otherServerModelSchema>;
export type OtherServerExecution = z.infer<typeof otherServerExecutionSchema>;
export type OtherServerPreviewFile = z.infer<
  typeof otherServerPreviewFileSchema
>;
export type OtherServerPreview = z.infer<typeof otherServerPreviewSchema>;
export type OtherServerProject = z.infer<typeof otherServerProjectSchema>;

export const otherServersContract = defineRpcContract({
  otherServerNames: { input: z.null(), output: z.array(z.string()) },
  otherServerThreads: {
    input: z.object({ server: z.string(), archived: z.boolean() }).strict(),
    output: otherServerThreadsSchema,
    tags: ({ archived }) => (archived ? [] : [OTHER_SERVER_THREADS_TAG]),
  },
  pairOtherServer: {
    input: z
      .object({ server: z.string(), code: z.string().trim().min(1) })
      .strict(),
    output: failureSchema,
  },
  otherServerProjects: {
    input: z.object({ server: z.string() }).strict(),
    output: failureSchema.extend({
      projects: z.array(otherServerProjectSchema),
    }),
  },
  otherServerExecution: {
    input: z
      .object({ server: z.string(), target: executionTargetSchema })
      .strict(),
    output: failureSchema.extend({
      execution: otherServerExecutionSchema.nullable(),
    }),
  },
  createOtherServerThread: {
    input: otherServerNewThreadSchema,
    output: failureSchema.extend({ threadId: z.string().nullable() }),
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
  otherServerPreview: {
    input: remoteThreadInputSchema.extend(otherServerPreviewFileSchema.shape),
    output: failureSchema.extend({
      preview: otherServerPreviewSchema.nullable(),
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
  setOtherServerThreadArchived: {
    input: remoteThreadInputSchema.extend({ archived: z.boolean() }),
    output: failureSchema,
  },
});
