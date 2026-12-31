import {
  cliCommand,
  defineCli,
  type BbPluginApi,
  type PluginCliResult,
} from "@get-bb/plugin-sdk";
import {
  createOtherServerThread,
  readOtherServerExecution,
  readOtherServerProjects,
} from "./other-server-execution";
import {
  readOtherServerPreview,
  serveOtherServerImage,
} from "./other-server-content";
import { pairOtherServer, withSavedCredentials } from "./other-server-pairing";
import { OTHER_SERVER_IMAGE_ROUTE } from "./other-server-route";
import {
  markOtherServerThreadRead,
  readOtherServerTimeline,
  readOtherServerTurnItems,
  sendToOtherServerThread,
  setOtherServerThreadArchived,
} from "./other-server-thread";
import {
  MAX_TIMELINE_PAGES,
  OTHER_SERVER_THREADS_TAG,
  otherServersContract,
  type OtherServerTimelineItem,
} from "./other-servers-contract";
import { parseOtherServers, readOtherServerThreads } from "./other-servers";

const SERVER_POSITIONAL = {
  name: "server",
  description: "The server's name in the otherServers setting",
  required: true,
} as const;

const REMOTE_THREAD_POSITIONALS = [
  SERVER_POSITIONAL,
  {
    name: "thread",
    description: "The thread's id on that server",
    required: true,
  },
] as const;

const PROJECT_POSITIONAL = {
  name: "project",
  description: "The project's id from other-server-projects",
  required: true,
} as const;

const MESSAGE_POSITIONAL = {
  name: "message",
  description: "The message to send",
  required: true,
} as const;

const JSON_OPTION = {
  type: "boolean",
  description: "Emit machine-readable JSON",
} as const;

const PROVIDER_OPTION = {
  type: "string",
  description: "A provider's id from other-server-models",
} as const;

const MODEL_OPTIONS = {
  model: {
    type: "string",
    description: "A model's id from other-server-models",
  },
  reasoning: {
    type: "string",
    description: "One of that model's reasoning levels",
  },
} as const;

const modelChoice = (options: { model?: string; reasoning?: string }) => ({
  ...(options.model === undefined ? {} : { model: options.model }),
  ...(options.reasoning === undefined
    ? {}
    : { reasoningLevel: options.reasoning }),
});

function formatTimelineItem(item: OtherServerTimelineItem): string {
  switch (item.kind) {
    case "message":
      return [
        `${item.role}: ${item.text}`,
        ...item.images.map((image) => `image: ${image}`),
        ...(item.fileCount === 0 ? [] : [`files: ${item.fileCount}`]),
      ].join("\n");
    case "error":
      return `error: ${item.text}`;
    case "steps":
      return `steps: ${item.steps.length}`;
    case "turn":
      return `steps: ${item.stepCount}`;
  }
}

const failedCommand = (error: string): PluginCliResult => ({
  exitCode: 1,
  stderr: error,
});

export default function inbox(bb: BbPluginApi) {
  const settings = bb.settings.define({
    otherServers: {
      type: "string",
      label: "Other bb servers",
      description:
        "Show the threads of other bb servers in the Inbox sidebar. Write one server per line as Name | https://address. Add | field=value to show only the threads whose field contains that value, such as | projectId=proj_abc. A getbb.app server asks for a pairing code in the sidebar.",
      experimental_multiline: true,
      default: "",
    },
  });
  const otherServers = async () =>
    withSavedCredentials(
      bb.storage.kv,
      parseOtherServers((await settings.get()).otherServers),
    );
  const findServer = async (name: string) =>
    (await otherServers()).find((server) => server.name === name) ?? {
      name,
      error: `No server is named ${name} in the Inbox settings`,
    };
  const refreshThreadLists = () =>
    bb.rpc.experimental_invalidate([OTHER_SERVER_THREADS_TAG]);

  const pairServer = async (name: string, code: string) => {
    const result = await pairOtherServer(
      bb.storage.kv,
      await findServer(name),
      code,
    );
    if (result.error === null) bb.rpc.experimental_invalidateAll();
    return result;
  };

  settings.onChange(() => bb.rpc.experimental_invalidateAll());

  bb.rpc.register(otherServersContract, {
    otherServerNames: async () =>
      (await otherServers()).map((server) => server.name),
    otherServerThreads: async ({ server, archived }) =>
      readOtherServerThreads(await findServer(server), archived),
    pairOtherServer: ({ server, code }) => pairServer(server, code),
    otherServerProjects: async ({ server }) =>
      readOtherServerProjects(await findServer(server)),
    otherServerExecution: async ({ server, target }) =>
      readOtherServerExecution(await findServer(server), target),
    createOtherServerThread: async ({ server, ...thread }) => {
      const result = await createOtherServerThread(
        await findServer(server),
        thread,
      );
      refreshThreadLists();
      return result;
    },
    otherServerTimeline: async ({ server, threadId, pageCount }) =>
      readOtherServerTimeline(await findServer(server), threadId, pageCount),
    otherServerTurnItems: async ({ server, threadId, turn }) =>
      readOtherServerTurnItems(await findServer(server), threadId, turn),
    otherServerPreview: async ({ server, threadId, ...file }) =>
      readOtherServerPreview(await findServer(server), threadId, file),
    sendToOtherServerThread: async ({ server, ...message }) => {
      const result = await sendToOtherServerThread(
        await findServer(server),
        message,
      );
      refreshThreadLists();
      return result;
    },
    markOtherServerThreadRead: async ({ server, threadId }) => {
      const result = await markOtherServerThreadRead(
        await findServer(server),
        threadId,
      );
      refreshThreadLists();
      return result;
    },
    setOtherServerThreadArchived: async ({ server, threadId, archived }) => {
      const result = await setOtherServerThreadArchived(
        await findServer(server),
        threadId,
        archived,
      );
      bb.rpc.experimental_invalidateAll();
      return result;
    },
  });

  bb.http.route("GET", OTHER_SERVER_IMAGE_ROUTE, async (context) => {
    const { server, threadId, path } = context.req.query();
    if (!server || !threadId || !path) {
      return new Response("Pass server, threadId and path", { status: 400 });
    }
    return serveOtherServerImage(await findServer(server), threadId, path);
  });

  bb.cli.register(
    defineCli({
      name: "inbox",
      summary: "Read the threads the Inbox sidebar shows",
      commands: {
        "other-servers": cliCommand({
          summary: "List the open threads of the other bb servers",
          description:
            "Reads every server in the Inbox plugin's otherServers setting. Each line has the server, status, title and URL of a thread, separated by tabs.",
          options: {
            archived: {
              type: "boolean",
              description: "List the archived threads instead",
            },
            json: JSON_OPTION,
          },
          async run(input) {
            const results = await Promise.all(
              (await otherServers()).map(async (server) => ({
                server: server.name,
                ...(await readOtherServerThreads(
                  server,
                  input.options.archived === true,
                )),
              })),
            );
            const failures = results.filter((result) => result.error !== null);
            return {
              exitCode: failures.length === 0 ? 0 : 1,
              stdout: input.options.json
                ? JSON.stringify(results)
                : results
                    .flatMap(({ server, threads }) =>
                      threads.map(({ dot, title, url }) =>
                        [server, dot ?? "read", title, url].join("\t"),
                      ),
                    )
                    .join("\n"),
              stderr: failures
                .map(({ server, error }) => `${server}: ${error}`)
                .join("\n"),
            };
          },
        }),
        "other-server-pair": cliCommand({
          summary: "Sign in to another getbb.app server",
          description:
            "Takes a pairing code from Settings → Mobile → Add mobile device on that server, or from bb connect machine-code there. A code works once and lasts ten minutes.",
          positionals: [
            SERVER_POSITIONAL,
            { name: "code", description: "The pairing code", required: true },
          ],
          async run({ positionals }) {
            const { error } = await pairServer(
              positionals.server,
              positionals.code,
            );
            if (error !== null) return failedCommand(error);
            return { exitCode: 0, stdout: "Paired" };
          },
        }),
        "other-server-thread": cliCommand({
          summary: "Read a thread on another bb server",
          description:
            "Prints the newest messages of the thread, oldest first. --pages reads further back.",
          positionals: REMOTE_THREAD_POSITIONALS,
          options: {
            pages: {
              type: "integer",
              description: "How many pages of messages to read",
              min: 1,
              max: MAX_TIMELINE_PAGES,
              default: 1,
            },
            json: JSON_OPTION,
          },
          async run({ positionals, options }) {
            const { error, timeline } = await readOtherServerTimeline(
              await findServer(positionals.server),
              positionals.thread,
              options.pages,
            );
            if (timeline === null) return failedCommand(error ?? "No answer");
            return {
              exitCode: 0,
              stdout: options.json
                ? JSON.stringify(timeline)
                : [
                    timeline.title,
                    timeline.url,
                    ...timeline.items.map(formatTimelineItem),
                  ].join("\n\n"),
            };
          },
        }),
        "other-server-preview": cliCommand({
          summary: "Read a page a thread on another bb server shows inline",
          description:
            "Prints the HTML or Markdown file of an inline-vis directive, with an HTML page's local images embedded.",
          positionals: [
            ...REMOTE_THREAD_POSITIONALS,
            {
              name: "file",
              description: "The directive's file attribute",
              required: true,
            },
          ],
          options: {
            workspace: {
              type: "boolean",
              description:
                "Read from the thread's folder instead of its thread storage",
            },
          },
          async run({ positionals, options }) {
            const { error, preview } = await readOtherServerPreview(
              await findServer(positionals.server),
              positionals.thread,
              {
                file: positionals.file,
                source: options.workspace ? "workspace" : "thread-storage",
              },
            );
            if (preview === null) return failedCommand(error ?? "No answer");
            return { exitCode: 0, stdout: preview.content };
          },
        }),
        "other-server-send": cliCommand({
          summary: "Send a message to a thread on another bb server",
          description:
            "A message to a running thread waits until its turn ends, unless --steer is given.",
          positionals: [...REMOTE_THREAD_POSITIONALS, MESSAGE_POSITIONAL],
          options: {
            steer: {
              type: "boolean",
              description: "Send into the running turn",
            },
            ...MODEL_OPTIONS,
          },
          async run({ positionals, options }) {
            const { error } = await sendToOtherServerThread(
              await findServer(positionals.server),
              {
                threadId: positionals.thread,
                text: positionals.message,
                mode: options.steer ? "steer-if-active" : "queue-if-active",
                ...modelChoice(options),
              },
            );
            if (error !== null) return failedCommand(error);
            refreshThreadLists();
            return { exitCode: 0, stdout: "Sent" };
          },
        }),
        "other-server-archive": cliCommand({
          summary: "Archive a thread on another bb server",
          description:
            "Archives the thread and the threads it started. --undo brings the thread back.",
          positionals: REMOTE_THREAD_POSITIONALS,
          options: {
            undo: { type: "boolean", description: "Unarchive the thread" },
          },
          async run({ positionals, options }) {
            const archived = options.undo !== true;
            const { error } = await setOtherServerThreadArchived(
              await findServer(positionals.server),
              positionals.thread,
              archived,
            );
            if (error !== null) return failedCommand(error);
            bb.rpc.experimental_invalidateAll();
            return {
              exitCode: 0,
              stdout: archived ? "Archived" : "Unarchived",
            };
          },
        }),
        "other-server-projects": cliCommand({
          summary: "List the projects of another bb server",
          description:
            "Each line has a project's id and name, separated by a tab.",
          positionals: [SERVER_POSITIONAL],
          options: { json: JSON_OPTION },
          async run({ positionals, options }) {
            const { error, projects } = await readOtherServerProjects(
              await findServer(positionals.server),
            );
            if (error !== null) return failedCommand(error);
            return {
              exitCode: 0,
              stdout: options.json
                ? JSON.stringify(projects)
                : projects.map(({ id, name }) => `${id}\t${name}`).join("\n"),
            };
          },
        }),
        "other-server-models": cliCommand({
          summary: "List the models a project on another bb server can use",
          description:
            "Prints the providers, then a line per model with its id and reasoning levels. * marks what a new thread uses by default.",
          positionals: [SERVER_POSITIONAL, PROJECT_POSITIONAL],
          options: { provider: PROVIDER_OPTION, json: JSON_OPTION },
          async run({ positionals, options }) {
            const { error, execution } = await readOtherServerExecution(
              await findServer(positionals.server),
              {
                kind: "project",
                projectId: positionals.project,
                providerId: options.provider ?? null,
              },
            );
            if (execution === null) return failedCommand(error ?? "No answer");
            const mark = (isDefault: boolean) => (isDefault ? "* " : "  ");
            return {
              exitCode: 0,
              stdout: options.json
                ? JSON.stringify(execution)
                : [
                    "Providers",
                    ...execution.providers.map(
                      ({ id }) => mark(id === execution.providerId) + id,
                    ),
                    "Models",
                    ...execution.models.map(
                      ({ id, reasoningLevels }) =>
                        `${mark(id === execution.model)}${id}\t${reasoningLevels.map((level) => level.id).join(",")}`,
                    ),
                  ].join("\n"),
              ...(execution.modelError === null
                ? {}
                : { stderr: execution.modelError }),
            };
          },
        }),
        "other-server-new": cliCommand({
          summary: "Start a thread on another bb server",
          description:
            "Prints the new thread's id. That server picks the machine and branch, and the model unless --model is given.",
          positionals: [
            SERVER_POSITIONAL,
            PROJECT_POSITIONAL,
            MESSAGE_POSITIONAL,
          ],
          options: { provider: PROVIDER_OPTION, ...MODEL_OPTIONS },
          async run({ positionals, options }) {
            const { error, threadId } = await createOtherServerThread(
              await findServer(positionals.server),
              {
                projectId: positionals.project,
                text: positionals.message,
                ...(options.provider === undefined
                  ? {}
                  : { providerId: options.provider }),
                ...modelChoice(options),
              },
            );
            if (threadId === null) return failedCommand(error ?? "No answer");
            refreshThreadLists();
            return { exitCode: 0, stdout: threadId };
          },
        }),
      },
    }),
  );
}
