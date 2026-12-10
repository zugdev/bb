import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const havenCleanupHostContract = defineRpcContract({
  teardownWorktree: {
    input: z.object({ path: z.string().min(1), mainPath: z.string().min(1) }).strict(),
    output: z
      .object({ droppedDbs: z.array(z.string()), removedCheck: z.string().nullable() })
      .strict(),
  },
  sweepDbs: {
    input: z.object({ mainPath: z.string().min(1), apply: z.boolean() }).strict(),
    output: z.object({ dbs: z.array(z.string()) }).strict(),
  },
  worktreeFacts: {
    input: z
      .object({
        worktrees: z.array(z.object({ path: z.string(), branch: z.string().nullable() }).strict()),
      })
      .strict(),
    output: z.array(
      z
        .object({
          path: z.string(),
          lastCommitAt: z.number().nullable(),
          prStates: z.array(z.string()).nullable(),
        })
        .strict(),
    ),
  },
});
