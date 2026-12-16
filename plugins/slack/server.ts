import { chmod, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  cliCommand,
  defineCli,
  PluginCliError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import {
  mentionedUserIds,
  parseChannelReference,
  pickWorkspace,
  renderMessage,
  slackAppCreateUrl,
  SlackClient,
  SLACK_USER_SCOPES,
  slackTimestamp,
  type SlackMessage,
  type Workspace,
} from "./slack.js";

const DAY_MS = 24 * 60 * 60_000;
const JSON_OPTION = {
  type: "boolean",
  description: "Emit machine-readable JSON",
} as const;
const WORKSPACE_OPTION = {
  type: "string",
  aliases: ["team"],
  description:
    "Workspace name, subdomain or team id; optional with one workspace or a Slack URL",
} as const;

function isWorkspace(value: unknown): value is Workspace {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return ["teamId", "team", "url", "user", "token"].every(
    (key) => typeof record[key] === "string",
  );
}

export default function slackPlugin(bb: BbPluginApi): void {
  const workspacesFile = () =>
    path.join(bb.storage.experimental_directory(), "workspaces.json");

  const loadWorkspaces = async (): Promise<Workspace[]> => {
    try {
      const parsed: unknown = JSON.parse(
        await readFile(workspacesFile(), "utf8"),
      );
      return Array.isArray(parsed) ? parsed.filter(isWorkspace) : [];
    } catch {
      return [];
    }
  };

  const saveWorkspaces = async (workspaces: readonly Workspace[]) => {
    await writeFile(workspacesFile(), JSON.stringify(workspaces, null, 2), {
      mode: 0o600,
    });
    await chmod(workspacesFile(), 0o600);
  };

  const workspaceFor = async (
    selector: string | undefined,
    workspaceHost: string | null,
  ) => {
    try {
      return pickWorkspace(await loadWorkspaces(), selector, workspaceHost);
    } catch (error) {
      throw new PluginCliError(
        error instanceof Error ? error.message : String(error),
        {
          code: "workspace_not_found",
          hint: "Run `bb slack workspace list` to see added workspaces.",
        },
      );
    }
  };

  const describeWorkspace = (workspace: Workspace) => ({
    teamId: workspace.teamId,
    team: workspace.team,
    url: workspace.url,
    user: workspace.user,
  });

  bb.cli.register(
    defineCli({
      name: "slack",
      summary: "Read Slack channels, threads and search results (read only)",
      commands: {
        setup: cliCommand({
          summary: "Print the steps to connect a Slack workspace",
          options: {},
          async run() {
            return {
              exitCode: 0,
              stdout: [
                "Connect a workspace (repeat for each one):",
                `1. Open ${slackAppCreateUrl()}`,
                "2. Pick the workspace, then Create. The manifest asks only for these user scopes:",
                `   ${SLACK_USER_SCOPES.join(", ")}`,
                "3. Open Install App, install it to the workspace, and copy the User OAuth Token (xoxp-...).",
                "4. Run: bb slack workspace add --token-stdin  (paste the token, then Enter)",
                "",
              ].join("\n"),
            };
          },
        }),
        "workspace add": cliCommand({
          summary: "Add a workspace from a Slack user token (xoxp-...)",
          options: {
            token: {
              type: "string",
              required: true,
              stdin: true,
              description:
                "User OAuth Token from the Slack app's Install App page",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const token = input.options.token.trim();
            if (!token.startsWith("xoxp-")) {
              throw new PluginCliError(
                "Expected a user token starting with xoxp-",
                {
                  code: "invalid_token",
                  hint: "Copy the User OAuth Token, not the Bot token.",
                },
              );
            }
            const auth = await new SlackClient(token, ctx.signal).call(
              "auth.test",
              {},
            );
            const workspace: Workspace = {
              teamId: String(auth.team_id),
              team: String(auth.team),
              url: String(auth.url),
              user: String(auth.user),
              token,
            };
            const others = (await loadWorkspaces()).filter(
              (existing) => existing.teamId !== workspace.teamId,
            );
            await saveWorkspaces([...others, workspace]);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(describeWorkspace(workspace))
                : `Added ${workspace.team} (${workspace.url}) as ${workspace.user}\n`,
            };
          },
        }),
        "workspace list": cliCommand({
          summary: "List added workspaces",
          options: { json: JSON_OPTION },
          async run(input) {
            const workspaces = (await loadWorkspaces()).map(describeWorkspace);
            if (input.options.json)
              return { exitCode: 0, stdout: JSON.stringify(workspaces) };
            if (workspaces.length === 0) {
              return {
                exitCode: 0,
                stdout: "No workspaces. Run `bb slack setup`.\n",
              };
            }
            return {
              exitCode: 0,
              stdout: workspaces
                .map(
                  (workspace) =>
                    `${workspace.team}\t${workspace.url}\t${workspace.teamId}\t${workspace.user}`,
                )
                .join("\n")
                .concat("\n"),
            };
          },
        }),
        "workspace remove": cliCommand({
          summary: "Remove a workspace and its token",
          positionals: [
            {
              name: "workspace",
              description: "Workspace name, subdomain or team id",
              required: true,
            },
          ],
          options: {},
          async run(input) {
            const workspace = await workspaceFor(
              input.positionals.workspace,
              null,
            );
            await saveWorkspaces(
              (await loadWorkspaces()).filter(
                (existing) => existing.teamId !== workspace.teamId,
              ),
            );
            return { exitCode: 0, stdout: `Removed ${workspace.team}\n` };
          },
        }),
        channels: cliCommand({
          summary: "List channels you're in",
          options: {
            workspace: WORKSPACE_OPTION,
            query: {
              type: "string",
              description: "Only channels whose name contains this text",
            },
            all: {
              type: "boolean",
              description: "Include public channels you're not in",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const workspace = await workspaceFor(input.options.workspace, null);
            const query = input.options.query?.toLowerCase();
            const channels = (
              await new SlackClient(workspace.token, ctx.signal).listChannels()
            )
              .filter((channel) => input.options.all || channel.isMember)
              .filter(
                (channel) =>
                  query === undefined ||
                  channel.name.toLowerCase().includes(query),
              )
              .sort((a, b) => a.name.localeCompare(b.name));
            if (input.options.json)
              return { exitCode: 0, stdout: JSON.stringify(channels) };
            return {
              exitCode: 0,
              stdout: channels
                .map(
                  (channel) =>
                    `#${channel.name}\t${channel.id}${channel.isPrivate ? "\tprivate" : ""}${channel.isMember ? "" : "\tnot a member"}${channel.topic ? `\t${channel.topic}` : ""}`,
                )
                .join("\n")
                .concat("\n"),
            };
          },
        }),
        read: cliCommand({
          summary:
            "Print a channel's messages and thread replies, oldest first",
          positionals: [
            {
              name: "channel",
              description:
                "Channel name (#general), id (C0123), or a Slack link to the channel or a message",
              required: true,
            },
          ],
          options: {
            workspace: WORKSPACE_OPTION,
            since: {
              type: "duration",
              defaultUnit: "d",
              default: 7 * DAY_MS,
              description: "How far back to read (default 7d)",
            },
            until: {
              type: "duration",
              defaultUnit: "d",
              description: "Stop this long ago (default now)",
            },
            limit: {
              type: "integer",
              min: 1,
              max: 20000,
              default: 2000,
              description:
                "Most top-level messages to read, newest kept (default 2000, max 20000)",
            },
            "skip-threads": {
              type: "boolean",
              description: "Leave out thread replies",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const reference = parseChannelReference(input.positionals.channel);
            const workspace = await workspaceFor(
              input.options.workspace,
              reference.workspaceHost,
            );
            const client = new SlackClient(workspace.token, ctx.signal);
            const channelId = await client.resolveChannelId(reference.channel);
            const now = Date.now();
            const messages = await client.history(
              channelId,
              (now - input.options.since) / 1000,
              input.options.until === undefined
                ? undefined
                : (now - input.options.until) / 1000,
              input.options.limit,
            );
            const repliesByTs = new Map<string, SlackMessage[]>();
            if (!input.options["skip-threads"]) {
              for (const message of messages) {
                if (message.replyCount > 0) {
                  repliesByTs.set(
                    message.ts,
                    await client.replies(channelId, message.ts),
                  );
                }
              }
            }
            await client.loadUserNames(
              mentionedUserIds([
                ...messages,
                ...[...repliesByTs.values()].flat(),
              ]),
            );
            if (input.options.json) {
              return {
                exitCode: 0,
                stdout: JSON.stringify(
                  messages.map((message) => ({
                    ...message,
                    author:
                      message.user === null
                        ? message.botName
                        : client.userName(message.user),
                    replies: (repliesByTs.get(message.ts) ?? []).map(
                      (reply) => ({
                        ...reply,
                        author:
                          reply.user === null
                            ? reply.botName
                            : client.userName(reply.user),
                      }),
                    ),
                  })),
                ),
              };
            }
            const lines = [
              `# ${input.positionals.channel} in ${workspace.team}, ${messages.length} messages${messages[0] ? ` since ${slackTimestamp(messages[0].ts)}` : ""}`,
            ];
            for (const message of messages) {
              lines.push(renderMessage(message, client.userName, ""));
              for (const reply of repliesByTs.get(message.ts) ?? []) {
                lines.push(renderMessage(reply, client.userName, "    "));
              }
            }
            return { exitCode: 0, stdout: `${lines.join("\n")}\n` };
          },
        }),
        search: cliCommand({
          summary:
            "Search messages with Slack's search syntax (in:#channel from:@name after:2026-01-01)",
          positionals: [
            {
              name: "query",
              description: "Search query",
              required: true,
              variadic: true,
            },
          ],
          options: {
            workspace: WORKSPACE_OPTION,
            limit: {
              type: "integer",
              min: 1,
              max: 100,
              default: 20,
              description: "Most results (max 100)",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const workspace = await workspaceFor(input.options.workspace, null);
            const client = new SlackClient(workspace.token, ctx.signal);
            const response = await client.call("search.messages", {
              query: input.positionals.query.join(" "),
              count: input.options.limit,
              sort: "timestamp",
            });
            const matches = (
              (response.messages as { matches?: unknown[] } | undefined)
                ?.matches ?? []
            )
              .filter(
                (match): match is Record<string, unknown> =>
                  typeof match === "object" && match !== null,
              )
              .map((match) => ({
                ts: String(match.ts),
                channel: String(
                  (match.channel as { name?: unknown } | undefined)?.name ?? "",
                ),
                user: typeof match.user === "string" ? match.user : null,
                author:
                  typeof match.username === "string" ? match.username : null,
                text: typeof match.text === "string" ? match.text : "",
                permalink:
                  typeof match.permalink === "string" ? match.permalink : "",
              }));
            if (input.options.json)
              return { exitCode: 0, stdout: JSON.stringify(matches) };
            await client.loadUserNames(
              mentionedUserIds(
                matches.map((match) => ({
                  ...match,
                  botName: match.author,
                  replyCount: 0,
                  threadTs: null,
                })),
              ),
            );
            return {
              exitCode: 0,
              stdout: matches
                .map(
                  (match) =>
                    `${renderMessage({ ...match, botName: match.author, replyCount: 0, threadTs: null }, client.userName, "")}\n  #${match.channel} ${match.permalink}`,
                )
                .join("\n")
                .concat("\n"),
            };
          },
        }),
      },
    }),
  );
}
