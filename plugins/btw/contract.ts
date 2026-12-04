import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const btwHostContract = defineRpcContract({
  ask: {
    input: z.object({ system: z.string(), prompt: z.string().min(1) }).strict(),
    output: z.object({ answer: z.string() }).strict(),
  },
});

export const sideQuestionSchema = z
  .object({
    question: z.string(),
    answer: z.string().nullable(),
    error: z.string().nullable(),
  })
  .strict();
export type SideQuestion = z.infer<typeof sideQuestionSchema>;

const threadInput = z.object({ threadId: z.string().min(1) }).strict();

export const btwRpcContract = defineRpcContract({
  ask: {
    input: z.object({ threadId: z.string().min(1), question: z.string().trim().min(1) }).strict(),
    output: sideQuestionSchema,
  },
  current: {
    input: threadInput,
    output: sideQuestionSchema.nullable(),
  },
  dismiss: {
    input: threadInput,
    output: z.object({}).strict(),
  },
});
