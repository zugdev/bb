import { cliCommand, defineCli, type BbPluginApi } from "@get-bb/plugin-sdk";
import {
  orchestratorRpcContract,
  orchestratorScopeSchema,
  type OrchestratorScope,
} from "./contract.js";
import {
  DISPATCH_INSTRUCTIONS,
  dispatchPrompt,
  ORCHESTRATOR_INSTRUCTIONS,
  orchestratorPrompt,
  type ScopedThread,
} from "./scope.js";

const PERSONAL_PROJECT_ID = "proj_personal";

const THREAD_PAGE_SIZE = 500;

async function listEveryThread(
  bb: BbPluginApi,
  filters: Omit<
    Parameters<BbPluginApi["sdk"]["threads"]["list"]>[0],
    "limit" | "offset"
  >,
): Promise<Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["list"]>>> {
  const rows: Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["list"]>> = [];
  for (let offset = 0; ; offset += THREAD_PAGE_SIZE) {
    const page = await bb.sdk.threads.list({
      ...filters,
      limit: THREAD_PAGE_SIZE,
      offset,
    });
    rows.push(...page);
    if (page.length < THREAD_PAGE_SIZE) return rows;
  }
}

export default function plugin(bb: BbPluginApi) {
  function toScoped(thread: {
    id: string;
    title: string | null;
    status: string;
    projectId: string;
    environmentId: string | null;
  }): ScopedThread {
    return {
      id: thread.id,
      title: thread.title,
      status: thread.status,
      projectId: thread.projectId,
      environmentId: thread.environmentId,
    };
  }

  async function startDispatch(request: string): Promise<string> {
    const [projects, threads] = await Promise.all([
      bb.sdk.projects.list(),
      listEveryThread(bb, { archived: false, hasParent: false }),
    ]);
    const thread = await bb.sdk.threads.spawn({
      projectId: PERSONAL_PROJECT_ID,
      environment: { type: "project-default" },
      title: `Manager: ${request.replace(/\s+/g, " ").slice(0, 60)}`,
      prompt: dispatchPrompt(
        request,
        [
          ...projects.map((project) => ({
            id: project.id,
            name: project.name,
            path:
              project.sources.find((source) => source.isDefault)?.path ?? null,
          })),
          { id: PERSONAL_PROJECT_ID, name: "Personal", path: null },
        ],
        threads
          .filter((listed) => listed.originPluginId !== bb.pluginId)
          .map((listed) => ({
            ...toScoped(listed),
            snoozedUntil: listed.snoozedUntil,
            updatedAt: listed.updatedAt,
          })),
        Date.now(),
      ),
      pluginMetadata: { dispatch: true },
    });
    return thread.id;
  }

  async function start(scope: OrchestratorScope): Promise<string> {
    if (scope.kind === "everything") return startDispatch(scope.request);
    let threads: ScopedThread[];
    let projectId: string;
    let label: string;
    if (scope.kind === "project") {
      const project = await bb.sdk.projects.get({ projectId: scope.projectId });
      const listed = await listEveryThread(bb, {
        projectId: scope.projectId,
        archived: false,
      });
      threads = listed
        .filter((thread) => thread.originPluginId !== bb.pluginId)
        .map(toScoped);
      projectId = scope.projectId;
      label = `the ${project.name} project`;
    } else {
      threads = await Promise.all(
        scope.threadIds.map(async (threadId) =>
          toScoped(await bb.sdk.threads.get({ threadId })),
        ),
      );
      const projectIds = new Set(threads.map((thread) => thread.projectId));
      projectId =
        projectIds.size === 1 ? [...projectIds][0]! : PERSONAL_PROJECT_ID;
      label = `the ${threads.length} threads open in one of the user's tabs`;
    }
    const thread = await bb.sdk.threads.spawn({
      projectId,
      environment: { type: "project-default" },
      title:
        scope.kind === "project"
          ? `Orchestrate: ${label.replace(/^the | project$/g, "")}`
          : "Orchestrate: tab",
      prompt: orchestratorPrompt(label, threads),
      pluginMetadata: { orchestrator: true },
    });
    return thread.id;
  }

  bb.agents.configure((context) => {
    if (context.pluginMetadata.dispatch === true) {
      return { tools: [], skills: [], instructions: DISPATCH_INSTRUCTIONS };
    }
    return context.pluginMetadata.orchestrator === true
      ? { tools: [], skills: [], instructions: ORCHESTRATOR_INSTRUCTIONS }
      : { tools: [], skills: [] };
  });

  bb.rpc.register(orchestratorRpcContract, {
    async "orchestrator.start"(scope) {
      return { threadId: await start(scope) };
    },
  });

  bb.cli.register(
    defineCli({
      name: "orchestrate",
      summary:
        "Start an agent that stands in for you over a project or a set of threads",
      commands: {
        project: cliCommand({
          summary: "Orchestrate every open thread in a project",
          positionals: [
            {
              name: "projectId",
              description: "Project id from `bb project list`",
              required: true,
            },
          ],
          async run(input) {
            return {
              exitCode: 0,
              stdout: await start({
                kind: "project",
                projectId: input.positionals.projectId,
              }),
            };
          },
        }),
        everything: cliCommand({
          summary:
            "Carry out one request across every project and thread, skipping where it doesn't apply",
          positionals: [
            {
              name: "request",
              description: "What to do, in plain words",
              required: true,
            },
          ],
          async run(input) {
            return {
              exitCode: 0,
              stdout: await start(
                orchestratorScopeSchema.parse({
                  kind: "everything",
                  request: input.positionals.request,
                }),
              ),
            };
          },
        }),
        threads: cliCommand({
          summary: "Orchestrate the given threads",
          positionals: [
            {
              name: "threadIds",
              description: "Thread ids",
              required: true,
              variadic: true,
            },
          ],
          async run(input) {
            return {
              exitCode: 0,
              stdout: await start({
                kind: "threads",
                threadIds: input.positionals.threadIds,
              }),
            };
          },
        }),
      },
    }),
  );
}
