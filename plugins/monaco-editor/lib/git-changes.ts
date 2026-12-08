import { useMemo } from "react";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import {
  experimental_useRpcKeyedQuery,
  experimental_useRpcQuery,
} from "@get-bb/plugin-sdk/app";
import { z } from "zod";

const GIT_PLUGIN_ID = "bb--git";

const environmentIdSchema = z.string().min(1);

const diffTargetSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("uncommitted") }).strict(),
  z
    .object({ type: z.literal("all"), mergeBaseBranch: z.string().min(1) })
    .strict(),
]);
type DiffTarget = z.infer<typeof diffTargetSchema>;

const fileSideQuerySchema = z.discriminatedUnion("target", [
  z
    .object({
      target: z.literal("uncommitted"),
      path: z.string().min(1),
      side: z.literal("old"),
    })
    .strict(),
  z
    .object({
      target: z.literal("all"),
      mergeBaseRef: z.string().min(1),
      path: z.string().min(1),
      side: z.literal("old"),
    })
    .strict(),
]);

const changeKindSchema = z.string();

const gitReadContract = defineRpcContract({
  status: {
    input: z.object({ keys: z.array(environmentIdSchema).min(1) }).strict(),
    output: z.record(
      z.string(),
      z.object({
        outcome: z.string(),
        workspace: z
          .object({
            mergeBase: z
              .object({ mergeBaseBranch: z.string() })
              .nullable(),
          })
          .optional(),
      }),
    ),
    keyTags: (key: string) => [`status:${key}`],
  },
  files: {
    input: z
      .object({
        environmentId: environmentIdSchema,
        target: diffTargetSchema,
        ignoreWhitespace: z.boolean(),
      })
      .strict(),
    output: z.object({
      outcome: z.string(),
      files: z
        .array(
          z.object({
            path: z.string(),
            previousPath: z.string().nullable(),
            changeKind: changeKindSchema,
            additions: z.number(),
            deletions: z.number(),
            binary: z.boolean(),
          }),
        )
        .optional(),
      mergeBaseRef: z.string().nullable().optional(),
    }),
    tags: ({ environmentId }: { environmentId: string }) => [
      `files:${environmentId}`,
    ],
  },
  fileSide: {
    input: z
      .object({ environmentId: environmentIdSchema, query: fileSideQuerySchema })
      .strict(),
    output: z.object({
      outcome: z.string(),
      file: z
        .object({
          content: z.string(),
          contentEncoding: z.enum(["base64", "utf8"]),
        })
        .optional(),
    }),
  },
});

export interface ChangedFile {
  path: string;
  previousPath: string | null;
  changeKind: string;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface WorkspaceChanges {
  files: readonly ChangedFile[];
  target: DiffTarget;
  mergeBaseRef: string | null;
}

export function useWorkspaceChanges(
  environmentId: string | null,
): WorkspaceChanges | null {
  const enabled = environmentId !== null;
  const status = experimental_useRpcKeyedQuery({
    pluginId: GIT_PLUGIN_ID,
    contract: gitReadContract,
    method: "status",
    keys: environmentId === null ? [] : [environmentId],
    enabled,
  });
  const mergeBaseBranch =
    environmentId === null
      ? null
      : (status.data?.[environmentId]?.workspace?.mergeBase?.mergeBaseBranch ??
        null);
  const target = useMemo<DiffTarget>(
    () =>
      mergeBaseBranch === null
        ? { type: "uncommitted" }
        : { type: "all", mergeBaseBranch },
    [mergeBaseBranch],
  );
  const files = experimental_useRpcQuery({
    pluginId: GIT_PLUGIN_ID,
    contract: gitReadContract,
    method: "files",
    input: { environmentId: environmentId ?? "", target, ignoreWhitespace: false },
    enabled: enabled && status.data !== undefined,
  });
  return useMemo(() => {
    const data = files.data;
    if (data?.outcome !== "available" || data.files === undefined) return null;
    return { files: data.files, target, mergeBaseRef: data.mergeBaseRef ?? null };
  }, [files.data, target]);
}

export type BaseContent =
  | { kind: "loading" }
  | { kind: "ready"; content: string };

export function useBaseContent(
  environmentId: string | null,
  changes: WorkspaceChanges | null,
  path: string | null,
): BaseContent {
  const change =
    path === null ? undefined : changes?.files.find((file) => file.path === path);
  const basePath = change?.previousPath ?? path;
  const query =
    changes === null || basePath === null || change === undefined
      ? null
      : changes.target.type === "uncommitted"
        ? { target: "uncommitted" as const, path: basePath, side: "old" as const }
        : changes.mergeBaseRef === null
          ? null
          : {
              target: "all" as const,
              mergeBaseRef: changes.mergeBaseRef,
              path: basePath,
              side: "old" as const,
            };
  const isAdded = change?.changeKind === "added";
  const side = experimental_useRpcQuery({
    pluginId: GIT_PLUGIN_ID,
    contract: gitReadContract,
    method: "fileSide",
    input: {
      environmentId: environmentId ?? "",
      query: query ?? { target: "uncommitted", path: "-", side: "old" },
    },
    enabled: environmentId !== null && query !== null && !isAdded,
  });
  if (path === null) return { kind: "loading" };
  if (change === undefined || isAdded) return { kind: "ready", content: "" };
  if (side.error !== null) return { kind: "ready", content: "" };
  const data = side.data;
  if (data === undefined) return { kind: "loading" };
  if (data.outcome !== "available" || data.file?.contentEncoding !== "utf8") {
    return { kind: "ready", content: "" };
  }
  return { kind: "ready", content: data.file.content };
}
