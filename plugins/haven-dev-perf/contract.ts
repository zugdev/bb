import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const fileIdentity = { path: z.string(), ino: z.number(), birthMs: z.number() };

export const cursorSchema = z.object({ ...fileIdentity, offset: z.number() }).strict();
export type Cursor = z.infer<typeof cursorSchema>;

export const chunkSchema = z
  .object({
    ...fileIdentity,
    worktree: z.string(),
    branch: z.string(),
    head: z.string(),
    mtimeMs: z.number(),
    nextOffset: z.number(),
    text: z.string(),
  })
  .strict();
export type Chunk = z.infer<typeof chunkSchema>;

export const havenDevPerfHostContract = defineRpcContract({
  read: {
    input: z.object({ cursors: z.array(cursorSchema) }).strict(),
    output: z.object({ chunks: z.array(chunkSchema), more: z.boolean() }).strict(),
  },
  writeReport: {
    input: z.object({ name: z.string().regex(/^[\w.-]+\.md$/u), markdown: z.string() }).strict(),
    output: z.object({ path: z.string() }).strict(),
  },
});
