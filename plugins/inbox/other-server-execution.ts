import { z } from "zod";
import type {
  OtherServerExecution,
  OtherServerExecutionTarget,
  OtherServerModel,
  OtherServerNewThread,
  OtherServerProject,
} from "./other-servers-contract";
import { remoteThreadPath } from "./other-server-thread";
import {
  describeServerFailure,
  postToServer,
  requestDeadline,
  requestServer,
  type OtherServer,
  type ReachableServer,
} from "./other-servers";

const remoteProjectsSchema = z.array(
  z.object({ id: z.string().min(1), name: z.string() }),
);

const remoteThreadSchema = z.object({
  projectId: z.string().min(1),
  providerId: z.string(),
  environmentId: z.string().nullable(),
});

const remoteDefaultsSchema = z
  .object({
    providerId: z.string().optional(),
    model: z.string(),
    reasoningLevel: z.string().nullish(),
  })
  .nullable();

type RemoteDefaults = z.infer<typeof remoteDefaultsSchema>;

const remoteModelSchema = z.object({
  model: z.string(),
  displayName: z.string(),
  isDefault: z.boolean(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })),
  defaultReasoningEffort: z.string().nullish(),
});

const remoteExecutionOptionsSchema = z.object({
  providers: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      available: z.boolean(),
      reasoningLevels: z
        .array(z.object({ id: z.string(), label: z.string() }))
        .default([]),
    }),
  ),
  models: z.array(remoteModelSchema),
  selectedOnlyModels: z.array(remoteModelSchema).default([]),
  modelLoadError: z.object({ detail: z.string().nullish() }).nullish(),
});

interface ExecutionScope {
  providerId: string | null;
  defaults: RemoteDefaults;
  query: Record<string, string>;
}

async function readJson<Schema extends z.ZodType>(
  server: ReachableServer,
  path: string,
  schema: Schema,
  signal: AbortSignal,
): Promise<z.infer<Schema>> {
  const response = await requestServer(server, path, signal);
  return schema.parse(await response.json());
}

async function readThreadScope(
  server: ReachableServer,
  threadId: string,
  signal: AbortSignal,
): Promise<ExecutionScope> {
  const threadPath = remoteThreadPath(threadId);
  const [thread, defaults] = await Promise.all([
    readJson(server, threadPath, remoteThreadSchema, signal),
    readJson(
      server,
      `${threadPath}/default-execution-options`,
      remoteDefaultsSchema,
      signal,
    ),
  ]);
  const { providerId, projectId, environmentId } = thread;
  return {
    providerId,
    defaults,
    query: environmentId === null ? { projectId } : { environmentId },
  };
}

async function readProjectScope(
  server: ReachableServer,
  projectId: string,
  chosenProviderId: string | null,
  signal: AbortSignal,
): Promise<ExecutionScope> {
  const defaults = await readJson(
    server,
    `/projects/${encodeURIComponent(projectId)}/default-execution-options`,
    remoteDefaultsSchema,
    signal,
  );
  const defaultProviderId = defaults?.providerId ?? null;
  const providerId = chosenProviderId ?? defaultProviderId;
  return {
    providerId,
    defaults: providerId === defaultProviderId ? defaults : null,
    query: { projectId },
  };
}

export async function readOtherServerExecution(
  server: OtherServer,
  target: OtherServerExecutionTarget,
): Promise<{ error: string | null; execution: OtherServerExecution | null }> {
  if (server.error !== null) return { error: server.error, execution: null };
  const signal = requestDeadline();
  try {
    const { providerId, defaults, query } =
      target.kind === "thread"
        ? await readThreadScope(server, target.threadId, signal)
        : await readProjectScope(
            server,
            target.projectId,
            target.providerId,
            signal,
          );
    const search = new URLSearchParams({
      ...query,
      ...(providerId === null ? {} : { providerId }),
      ...(defaults === null ? {} : { selectedModel: defaults.model }),
    });
    const options = await readJson(
      server,
      `/system/execution-options?${search}`,
      remoteExecutionOptionsSchema,
      signal,
    );
    const shownProviderId = providerId ?? options.providers[0]?.id ?? null;
    const labels = new Map(
      options.providers
        .find(({ id }) => id === shownProviderId)
        ?.reasoningLevels.map(({ id, label }) => [id, label]),
    );
    const models = [...options.models, ...options.selectedOnlyModels].map(
      (model): OtherServerModel => ({
        id: model.model,
        name: model.displayName,
        reasoningLevels: model.supportedReasoningEfforts.map(
          ({ reasoningEffort: id }) => ({ id, label: labels.get(id) ?? id }),
        ),
        defaultReasoningLevel: model.defaultReasoningEffort ?? null,
      }),
    );
    const catalogDefault = options.models.find(({ isDefault }) => isDefault);
    const model = defaults?.model ?? catalogDefault?.model ?? null;
    const reasoningLevel =
      defaults?.reasoningLevel ?? catalogDefault?.defaultReasoningEffort;
    const isListedLevel = models
      .find(({ id }) => id === model)
      ?.reasoningLevels.some(({ id }) => id === reasoningLevel);
    return {
      error: null,
      execution: {
        providers: options.providers
          .filter(({ id, available }) => available || id === shownProviderId)
          .map(({ id, displayName }) => ({ id, name: displayName })),
        providerId: shownProviderId,
        model,
        reasoningLevel: isListedLevel ? (reasoningLevel ?? null) : null,
        models,
        modelError: options.modelLoadError
          ? (options.modelLoadError.detail ?? "Couldn't load the models")
          : null,
      },
    };
  } catch (error) {
    return { error: describeServerFailure(error), execution: null };
  }
}

export async function readOtherServerProjects(
  server: OtherServer,
): Promise<{ error: string | null; projects: OtherServerProject[] }> {
  if (server.error !== null) return { error: server.error, projects: [] };
  try {
    return {
      error: null,
      projects: await readJson(
        server,
        "/projects?includePersonal=true",
        remoteProjectsSchema,
        requestDeadline(),
      ),
    };
  } catch (error) {
    return { error: describeServerFailure(error), projects: [] };
  }
}

export async function createOtherServerThread(
  server: OtherServer,
  { text, ...options }: OtherServerNewThread,
): Promise<{ error: string | null; threadId: string | null }> {
  if (server.error !== null) return { error: server.error, threadId: null };
  try {
    const response = await postToServer(server, "/threads", {
      origin: "app",
      environment: { type: "project-default" },
      input: [{ type: "text", text, mentions: [] }],
      ...options,
    });
    const { id } = z
      .object({ id: z.string().min(1) })
      .parse(await response.json());
    return { error: null, threadId: id };
  } catch (error) {
    return { error: describeServerFailure(error), threadId: null };
  }
}
