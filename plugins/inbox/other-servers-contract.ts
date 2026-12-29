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

export type OtherServerThread = z.infer<typeof otherServerThreadSchema>;
export type OtherServerThreads = z.infer<typeof otherServerThreadsSchema>;

export const otherServersContract = defineRpcContract({
  otherServerNames: { input: z.null(), output: z.array(z.string()) },
  otherServerThreads: {
    input: z.object({ server: z.string() }).strict(),
    output: otherServerThreadsSchema,
  },
});
