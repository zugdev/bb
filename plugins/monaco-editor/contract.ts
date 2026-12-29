import { defineService, method } from "@get-bb/plugin";
import { z } from "zod";

export const sourceSchema = z
  .object({
    kind: z.enum(["workspace", "host", "thread-storage"]),
    threadId: z.string().nullable(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    experimental_hostId: z.string().optional(),
  })
  .strict();

const fileSchema = z
  .object({ path: z.string().min(1), source: sourceSchema })
  .strict();

export const positionSchema = fileSchema.extend({
  content: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
});

export const MonacoEditor = defineService("monaco-editor", {
  assets: method({
    output: z.object({ baseUrl: z.string(), expiresAtMs: z.number() }),
    alias: "assets",
  }),
  read: method({
    input: fileSchema,
    output: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("text"),
        content: z.string(),
        sha256: z.string(),
        absolutePath: z.string(),
        relativePath: z.string(),
      }),
      z.object({ kind: z.literal("unsupported"), reason: z.string() }),
    ]),
    alias: "read",
  }),
  tree: method({
    input: fileSchema,
    output: z.object({
      root: z.string(),
      entries: z.array(
        z.object({
          path: z.string(),
          kind: z.enum(["file", "directory"]),
        }),
      ),
      truncated: z.boolean(),
    }),
    alias: "tree",
  }),
  definition: method({
    input: positionSchema,
    output: z.object({
      definitions: z.array(
        z.object({
          absolutePath: z.string(),
          relativePath: z.string().nullable(),
          startLine: z.number(),
          startColumn: z.number(),
          endLine: z.number(),
          endColumn: z.number(),
        }),
      ),
    }),
    alias: "definition",
  }),
  hover: method({
    input: positionSchema,
    output: z.object({ contents: z.array(z.string()) }),
    alias: "hover",
  }),
  write: method({
    input: fileSchema.extend({
      content: z.string(),
      expectedSha256: z.string().nullable(),
    }),
    output: z.discriminatedUnion("outcome", [
      z.object({ outcome: z.literal("written"), sha256: z.string() }),
      z.object({
        outcome: z.literal("conflict"),
        currentSha256: z.string().nullable(),
      }),
    ]),
    alias: "write",
  }),
});

const hostPositionSchema = z
  .object({
    file: z.string().min(1),
    content: z.string(),
    line: z.number().int().positive(),
    offset: z.number().int().positive(),
  })
  .strict();

const locationSchema = z
  .object({ line: z.number().int(), offset: z.number().int() })
  .strict();

export const MonacoEditorHost = defineService(
  "monaco-editor/host",
  {
    definition: method({
      input: hostPositionSchema,
      output: z
        .object({
          definitions: z.array(
            z
              .object({
                file: z.string(),
                start: locationSchema,
                end: locationSchema,
              })
              .strict(),
          ),
        })
        .strict(),
    }),
    hover: method({
      input: hostPositionSchema,
      output: z.object({ contents: z.array(z.string()) }).strict(),
    }),
  },
  { on: "host" },
);
