import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const USAGE_TAG = "usage";

const cursorSchema = z
  .object({
    path: z.string(),
    ino: z.number(),
    birthMs: z.number(),
    offset: z.number(),
    model: z.string().nullable(),
  })
  .strict();
export type Cursor = z.infer<typeof cursorSchema>;

const responseSchema = z
  .object({
    id: z.string(),
    sessionId: z.string(),
    agentId: z.string().nullable(),
    model: z.string(),
    ts: z.number(),
    input: z.number(),
    cacheRead: z.number(),
    cacheWrite5m: z.number(),
    cacheWrite1h: z.number(),
    output: z.number(),
  })
  .strict();
export type ModelResponse = z.infer<typeof responseSchema>;

const sessionSchema = z
  .object({ id: z.string(), cwd: z.string(), provider: z.string() })
  .strict();
export type Session = z.infer<typeof sessionSchema>;

const agentSchema = z
  .object({
    id: z.string(),
    type: z.string(),
    description: z.string().nullable(),
  })
  .strict();
export type Agent = z.infer<typeof agentSchema>;

const sessionTitleSchema = z
  .object({ sessionId: z.string(), title: z.string() })
  .strict();
export type SessionTitle = z.infer<typeof sessionTitleSchema>;

const logChunkSchema = z
  .object({
    cursor: cursorSchema,
    responses: z.array(responseSchema),
    sessions: z.array(sessionSchema),
    agents: z.array(agentSchema),
    titles: z.array(sessionTitleSchema),
  })
  .strict();
export type LogChunk = z.infer<typeof logChunkSchema>;

export const tokenUsageHostContract = defineRpcContract({
  read: {
    input: z.object({ cursors: z.array(cursorSchema) }).strict(),
    output: z
      .object({ chunks: z.array(logChunkSchema), more: z.boolean() })
      .strict(),
  },
});

const amountsSchema = z.object({
  input: z.number(),
  cacheRead: z.number(),
  cacheWrite5m: z.number(),
  cacheWrite1h: z.number(),
  output: z.number(),
});
export type Amounts = z.infer<typeof amountsSchema>;

const spendSchema = z.object({
  cost: z.number(),
  tokens: z.number(),
  responses: z.number(),
});

const projectSpendSchema = spendSchema.extend({
  id: z.string(),
  name: z.string(),
  outside: z.boolean(),
  colorSlot: z.number().nullable(),
});
export type ProjectSpend = z.infer<typeof projectSpendSchema>;

const providerSpendSchema = spendSchema.extend({
  id: z.string(),
  name: z.string(),
});

const threadSpendSchema = spendSchema.extend({
  id: z.string(),
  title: z.string(),
  threadId: z.string().nullable(),
  projectName: z.string(),
  subagentCost: z.number(),
  lastAt: z.number(),
});
export type ThreadSpend = z.infer<typeof threadSpendSchema>;

const modelSpendSchema = spendSchema.extend({
  model: z.string(),
  priced: z.boolean(),
});
export type ModelSpend = z.infer<typeof modelSpendSchema>;

const agentTypeSpendSchema = spendSchema.extend({
  type: z.string(),
  agents: z.number(),
});

const reportSchema = z.object({
  collecting: z.boolean(),
  from: z.string(),
  to: z.string(),
  total: spendSchema,
  previousCost: z.number().nullable(),
  subagentCost: z.number(),
  tokens: amountsSchema,
  costs: amountsSchema,
  days: z.array(
    z.object({ day: z.string(), projectId: z.string(), cost: z.number() }),
  ),
  providers: z.array(providerSpendSchema),
  projects: z.array(projectSpendSchema),
  threads: z.array(threadSpendSchema),
  models: z.array(modelSpendSchema),
  agentTypes: z.array(agentTypeSpendSchema),
});
export type UsageReport = z.infer<typeof reportSchema>;
export type Usage = Omit<UsageReport, "collecting">;

const threadDetailSchema = z.object({
  costs: amountsSchema,
  models: z.array(modelSpendSchema),
  agents: z.array(
    spendSchema.extend({
      id: z.string(),
      type: z.string(),
      description: z.string().nullable(),
    }),
  ),
});
export type ThreadDetail = z.infer<typeof threadDetailSchema>;

const daySchema = z.iso.date();
export const periodSchema = z.union([
  z.object({ days: z.number().int().positive().nullable() }).strict(),
  z.object({ from: daySchema.nullable(), to: daySchema.nullable() }).strict(),
]);
export type Period = z.infer<typeof periodSchema>;

export const tokenUsageRpcContract = defineRpcContract({
  "usage.report": {
    tags: () => [USAGE_TAG],
    input: z
      .object({
        period: periodSchema,
        projectId: z.string().nullable(),
        provider: z.string().nullable(),
      })
      .strict(),
    output: reportSchema,
  },
  "usage.thread": {
    tags: () => [USAGE_TAG],
    input: z.object({ period: periodSchema, id: z.string() }).strict(),
    output: threadDetailSchema,
  },
});
