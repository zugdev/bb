import {
  cliCommand,
  defineCli,
  type BbPluginApi,
  type PluginCliResult,
} from "@get-bb/plugin-sdk";
import {
  markOtherServerThreadRead,
  readOtherServerTimeline,
  readOtherServerTurnItems,
  sendToOtherServerThread,
} from "./other-server-thread";
import {
  MAX_TIMELINE_PAGES,
  OTHER_SERVER_THREADS_TAG,
  otherServersContract,
  type OtherServerTimelineItem,
} from "./other-servers-contract";
import { parseOtherServers, readOtherServerThreads } from "./other-servers";

const REMOTE_THREAD_POSITIONALS = [
  {
    name: "server",
    description: "The server's name in the otherServers setting",
    required: true,
  },
  {
    name: "thread",
    description: "The thread's id on that server",
    required: true,
  },
] as const;

function formatTimelineItem(item: OtherServerTimelineItem): string {
  switch (item.kind) {
    case "message":
      return `${item.role}: ${item.text || `${item.attachmentCount} attachments`}`;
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
        "Show the open threads of other bb servers in the Inbox sidebar. Write one server per line as Name | https://address. Add | field=value to show only the threads whose field contains that value, such as | projectId=proj_abc.",
      experimental_multiline: true,
      default: "",
    },
  });
  const otherServers = async () =>
    parseOtherServers((await settings.get()).otherServers);
  const findServer = async (name: string) =>
    (await otherServers()).find((server) => server.name === name) ?? {
      name,
      error: `No server is named ${name} in the Inbox settings`,
    };
  const refreshThreadLists = () =>
    bb.rpc.experimental_invalidate([OTHER_SERVER_THREADS_TAG]);

  settings.onChange(() => bb.rpc.experimental_invalidateAll());

  bb.rpc.register(otherServersContract, {
    otherServerNames: async () =>
      (await otherServers()).map((server) => server.name),
    otherServerThreads: async ({ server }) =>
      readOtherServerThreads(await findServer(server)),
    otherServerTimeline: async ({ server, threadId, pageCount }) =>
      readOtherServerTimeline(await findServer(server), threadId, pageCount),
    otherServerTurnItems: async ({ server, threadId, turn }) =>
      readOtherServerTurnItems(await findServer(server), threadId, turn),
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
            json: {
              type: "boolean",
              description: "Emit machine-readable JSON",
            },
          },
          async run(input) {
            const results = await Promise.all(
              (await otherServers()).map(async (server) => ({
                server: server.name,
                ...(await readOtherServerThreads(server)),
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
            json: {
              type: "boolean",
              description: "Emit machine-readable JSON",
            },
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
        "other-server-send": cliCommand({
          summary: "Send a message to a thread on another bb server",
          description:
            "A message to a running thread waits until its turn ends, unless --steer is given.",
          positionals: [
            ...REMOTE_THREAD_POSITIONALS,
            {
              name: "message",
              description: "The message to send",
              required: true,
            },
          ],
          options: {
            steer: {
              type: "boolean",
              description: "Send into the running turn",
            },
          },
          async run({ positionals, options }) {
            const { error } = await sendToOtherServerThread(
              await findServer(positionals.server),
              {
                threadId: positionals.thread,
                text: positionals.message,
                mode: options.steer ? "steer-if-active" : "queue-if-active",
              },
            );
            if (error !== null) return failedCommand(error);
            refreshThreadLists();
            return { exitCode: 0, stdout: "Sent" };
          },
        }),
      },
    }),
  );
}
