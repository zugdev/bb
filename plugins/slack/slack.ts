export const SLACK_USER_SCOPES = [
  "channels:history",
  "channels:read",
  "groups:history",
  "groups:read",
  "users:read",
  "search:read",
] as const;

export interface Workspace {
  teamId: string;
  team: string;
  url: string;
  user: string;
  token: string;
  cookie: string | null;
}

export interface BrowserSession {
  cookie: string;
  tokens: string[];
}

export interface SlackMessage {
  ts: string;
  user: string | null;
  botName: string | null;
  text: string;
  replyCount: number;
  threadTs: string | null;
}

export interface SlackChannel {
  id: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
  isArchived: boolean;
  topic: string;
}

export interface ChannelReference {
  channel: string;
  workspaceHost: string | null;
}

export class SlackApiError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
  ) {
    super(`Slack ${method} failed: ${code}`);
  }
}

type SlackResponse = Record<string, unknown> & { ok: boolean; error?: string };

const MAX_RATE_LIMIT_RETRIES = 3;

const READ_METHODS = new Set([
  "auth.test",
  "conversations.list",
  "conversations.history",
  "conversations.replies",
  "users.info",
  "search.messages",
]);

export const BROWSER_SESSION_SNIPPET =
  'copy(prompt("Paste the d cookie (xoxd-...)") + " " + Object.values(JSON.parse(localStorage.localConfig_v2).teams).map((team) => team.token).join(" "))';

export function parseBrowserSession(text: string): BrowserSession {
  const cookie = text.match(/xoxd-[^\s;"']+/)?.[0];
  if (cookie === undefined) {
    throw new Error("No d cookie (xoxd-...) in the pasted text");
  }
  const tokens = [...new Set(text.match(/xoxc-[A-Za-z0-9-]+/g) ?? [])];
  if (tokens.length === 0) {
    throw new Error("No session tokens (xoxc-...) in the pasted text");
  }
  return { cookie, tokens };
}

export function slackAppManifest(): object {
  return {
    display_information: {
      name: "bb reader",
      description: "Read-only access for bb agents",
    },
    oauth_config: { scopes: { user: [...SLACK_USER_SCOPES] } },
    settings: {
      org_deploy_enabled: false,
      socket_mode_enabled: false,
      token_rotation_enabled: false,
    },
  };
}

export function slackAppCreateUrl(): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackAppManifest()))}`;
}

export function parseChannelReference(input: string): ChannelReference {
  const trimmed = input.trim();
  const url = URL.canParse(trimmed) ? new URL(trimmed) : null;
  if (url !== null) {
    const archived = url.pathname.match(/\/archives\/([A-Z0-9]+)/);
    const client = url.pathname.match(/\/client\/[A-Z0-9]+\/([A-Z0-9]+)/);
    const channel = archived?.[1] ?? client?.[1];
    if (channel === undefined) {
      throw new Error(`No channel id in ${trimmed}`);
    }
    return {
      channel,
      workspaceHost: url.hostname === "app.slack.com" ? null : url.hostname,
    };
  }
  return { channel: trimmed.replace(/^#/, ""), workspaceHost: null };
}

export function pickWorkspace(
  workspaces: readonly Workspace[],
  selector: string | undefined,
  workspaceHost: string | null,
): Workspace {
  if (workspaces.length === 0) {
    throw new Error("No Slack workspace added. Run `bb slack setup`.");
  }
  const wanted = selector?.toLowerCase() ?? workspaceHost?.toLowerCase();
  if (wanted === undefined) {
    if (workspaces.length === 1) return workspaces[0]!;
    throw new Error(
      `Pass --workspace with one of: ${workspaces.map((workspace) => workspace.team).join(", ")}`,
    );
  }
  const match = workspaces.find(
    (workspace) =>
      workspace.teamId.toLowerCase() === wanted ||
      workspace.team.toLowerCase() === wanted ||
      new URL(workspace.url).hostname.toLowerCase() === wanted ||
      new URL(workspace.url).hostname.split(".")[0]!.toLowerCase() === wanted,
  );
  if (match === undefined) {
    throw new Error(
      `No workspace matches ${wanted}. Added: ${workspaces.map((workspace) => workspace.team).join(", ")}`,
    );
  }
  return match;
}

export function slackTimestamp(ts: string): string {
  const date = new Date(Number(ts) * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function renderSlackText(
  text: string,
  userName: (userId: string) => string,
): string {
  return text
    .replace(
      /<@([A-Z0-9]+)(?:\|[^>]+)?>/g,
      (_, id: string) => `@${userName(id)}`,
    )
    .replace(/<#[A-Z0-9]+\|([^>]+)>/g, "#$1")
    .replace(/<!(here|channel|everyone)>/g, "@$1")
    .replace(/<!subteam\^[A-Z0-9]+\|([^>]+)>/g, "$1")
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, "$2 ($1)")
    .replace(/<(https?:[^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function renderMessage(
  message: SlackMessage,
  userName: (userId: string) => string,
  indent: string,
): string {
  const author =
    message.user !== null ? userName(message.user) : (message.botName ?? "bot");
  const body = renderSlackText(message.text, userName).replace(
    /\n/g,
    `\n${indent}  `,
  );
  return `${indent}[${slackTimestamp(message.ts)}] ${author}: ${body}`;
}

function parseMessage(raw: unknown): SlackMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.ts !== "string") return null;
  return {
    ts: record.ts,
    user: typeof record.user === "string" ? record.user : null,
    botName:
      typeof record.username === "string"
        ? record.username
        : typeof (record.bot_profile as { name?: unknown } | undefined)
              ?.name === "string"
          ? String((record.bot_profile as { name: string }).name)
          : null,
    text: typeof record.text === "string" ? record.text : "",
    replyCount: typeof record.reply_count === "number" ? record.reply_count : 0,
    threadTs: typeof record.thread_ts === "string" ? record.thread_ts : null,
  };
}

function parseChannel(raw: unknown): SlackChannel | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string") {
    return null;
  }
  const topic = record.topic as { value?: unknown } | undefined;
  return {
    id: record.id,
    name: record.name,
    isPrivate: record.is_private === true,
    isMember: record.is_member === true,
    isArchived: record.is_archived === true,
    topic: typeof topic?.value === "string" ? topic.value : "",
  };
}

export class SlackClient {
  private readonly userNames = new Map<string, string>();

  constructor(
    private readonly token: string,
    private readonly cookie: string | null,
    private readonly signal: AbortSignal | undefined,
  ) {}

  async call(
    method: string,
    params: Record<string, string | number | boolean | undefined>,
  ): Promise<SlackResponse> {
    if (!READ_METHODS.has(method)) {
      throw new Error(`Slack ${method} is not a read method`);
    }
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) body.set(key, String(value));
    }
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(`https://slack.com/api/${method}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(this.cookie === null ? {} : { cookie: `d=${this.cookie}` }),
        },
        body,
        signal: this.signal,
      });
      if (response.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
        const retryAfterSeconds = Number(
          response.headers.get("retry-after") ?? "5",
        );
        await new Promise((resolve) =>
          setTimeout(resolve, retryAfterSeconds * 1000),
        );
        continue;
      }
      const json = (await response.json()) as SlackResponse;
      if (!json.ok)
        throw new SlackApiError(
          method,
          json.error ?? `http_${response.status}`,
        );
      return json;
    }
  }

  async *paginate(
    method: string,
    params: Record<string, string | number | boolean | undefined>,
    key: string,
  ): AsyncGenerator<unknown> {
    let cursor: string | undefined;
    do {
      const page = await this.call(method, { ...params, cursor });
      const items = page[key];
      if (Array.isArray(items)) yield* items;
      const next = (
        page.response_metadata as { next_cursor?: unknown } | undefined
      )?.next_cursor;
      cursor = typeof next === "string" && next !== "" ? next : undefined;
    } while (cursor !== undefined);
  }

  async listChannels(): Promise<SlackChannel[]> {
    const channels: SlackChannel[] = [];
    for await (const raw of this.paginate(
      "conversations.list",
      {
        types: "public_channel,private_channel",
        exclude_archived: true,
        limit: 1000,
      },
      "channels",
    )) {
      const channel = parseChannel(raw);
      if (channel !== null) channels.push(channel);
    }
    return channels;
  }

  async resolveChannelId(channel: string): Promise<string> {
    if (/^[CG][A-Z0-9]{6,}$/.test(channel)) return channel;
    const match = (await this.listChannels()).find(
      (candidate) => candidate.name.toLowerCase() === channel.toLowerCase(),
    );
    if (match === undefined) throw new Error(`No channel named #${channel}`);
    return match.id;
  }

  async history(
    channelId: string,
    oldest: number,
    latest: number | undefined,
    limit: number,
  ): Promise<SlackMessage[]> {
    const messages: SlackMessage[] = [];
    for await (const raw of this.paginate(
      "conversations.history",
      { channel: channelId, oldest, latest, limit: Math.min(limit, 200) },
      "messages",
    )) {
      const message = parseMessage(raw);
      if (message !== null) messages.push(message);
      if (messages.length >= limit) break;
    }
    return messages.reverse();
  }

  async replies(channelId: string, threadTs: string): Promise<SlackMessage[]> {
    const messages: SlackMessage[] = [];
    for await (const raw of this.paginate(
      "conversations.replies",
      { channel: channelId, ts: threadTs, limit: 200 },
      "messages",
    )) {
      const message = parseMessage(raw);
      if (message !== null && message.ts !== threadTs) messages.push(message);
    }
    return messages;
  }

  async loadUserNames(userIds: Iterable<string>): Promise<void> {
    for (const id of userIds) {
      if (this.userNames.has(id)) continue;
      try {
        const response = await this.call("users.info", { user: id });
        const user = response.user as
          | {
              name?: string;
              real_name?: string;
              profile?: { display_name?: string };
            }
          | undefined;
        this.userNames.set(
          id,
          user?.profile?.display_name || user?.real_name || user?.name || id,
        );
      } catch {
        this.userNames.set(id, id);
      }
    }
  }

  userName = (id: string): string => this.userNames.get(id) ?? id;
}

export function mentionedUserIds(
  messages: readonly SlackMessage[],
): Set<string> {
  const ids = new Set<string>();
  for (const message of messages) {
    if (message.user !== null) ids.add(message.user);
    for (const match of message.text.matchAll(/<@([A-Z0-9]+)/g))
      ids.add(match[1]!);
  }
  return ids;
}
