import {
  DEFAULT_CONNECT_BASE_URL,
  deriveConnectBaseUrl,
} from "@bb/connect-client";
import { experimental_threadDisplayTitle } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type {
  OtherServerThread,
  OtherServerThreads,
} from "./other-servers-contract";

const PAGE_SIZE = 1_000;
const REQUEST_TIMEOUT_SECONDS = 30;
const RUNNING_STATUSES = new Set([
  "active",
  "provisioning",
  "starting",
  "stopping",
]);

interface FieldFilter {
  field: string;
  value: string;
}

export type OtherServer =
  | { name: string; error: string }
  | {
      name: string;
      error: null;
      url: string;
      filter: FieldFilter | null;
      machineCredential?: string;
    };

export type ReachableServer = Extract<OtherServer, { error: null }>;

const remoteThreadsSchema = z.array(
  z.looseObject({
    id: z.string().min(1),
    projectId: z.string().min(1),
    title: z.string().nullable(),
    titleFallback: z.string().nullable(),
    status: z.string(),
    runtime: z.object({ displayStatus: z.string() }),
    hasPendingInteraction: z.boolean(),
    lastReadAt: z.number().nullable(),
    latestAttentionAt: z.number(),
    archivedAt: z.number().nullable(),
  }),
);

type RemoteThread = z.infer<typeof remoteThreadsSchema>[number];

class OtherServerError extends Error {}
class SignInRequiredError extends OtherServerError {}

export const requestDeadline = () =>
  AbortSignal.timeout(REQUEST_TIMEOUT_SECONDS * 1_000);

function parseServerUrl(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const { protocol, origin, pathname } = new URL(address);
  if (protocol !== "https:" && protocol !== "http:") return null;
  return origin + pathname.replace(/\/+$/, "");
}

function parseServerLine(line: string): OtherServer {
  const [name = "", address = "", ...filterParts] = line
    .split("|")
    .map((part) => part.trim());
  const url = parseServerUrl(address);
  if (name === "" || url === null) {
    return { name: line, error: "Write this server as Name | https://address" };
  }
  const filter = filterParts.join("|");
  if (filter === "") return { name, error: null, url, filter: null };
  const [, field, value] = /^([^=]+)=(.+)$/.exec(filter) ?? [];
  if (field === undefined || value === undefined) {
    return { name, error: "Write the filter as field=value" };
  }
  return {
    name,
    error: null,
    url,
    filter: { field: field.trim(), value: value.trim() },
  };
}

export function parseOtherServers(setting: string): OtherServer[] {
  const lines = setting
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const names = new Set<string>();
  return [...new Set(lines)].map((line) => {
    const server = parseServerLine(line);
    if (names.has(server.name)) {
      return { name: line, error: `Another server is named ${server.name}` };
    }
    names.add(server.name);
    return server;
  });
}

function containsValue(node: unknown, value: string): boolean {
  if (typeof node === "object" && node !== null) {
    return Object.values(node).some((child) => containsValue(child, value));
  }
  return String(node) === value;
}

export function isRunning(thread: {
  runtime: { displayStatus: string };
}): boolean {
  return RUNNING_STATUSES.has(thread.runtime.displayStatus);
}

export function isUnread(thread: {
  lastReadAt: number | null;
  latestAttentionAt: number;
}): boolean {
  return (thread.lastReadAt ?? 0) < thread.latestAttentionAt;
}

function remoteThreadDot(thread: RemoteThread): OtherServerThread["dot"] {
  const unread = isUnread(thread);
  if (unread && thread.status === "error") return "failed";
  if (thread.hasPendingInteraction) return "waiting";
  if (isRunning(thread)) return "working";
  if (unread && thread.status === "idle") return "done";
  return null;
}

function answerMessage(body: string): string {
  try {
    const { message } = z
      .object({ message: z.string() })
      .parse(JSON.parse(body));
    return `: ${message}`;
  } catch {
    return "";
  }
}

export const acceptsPairingCode = (server: ReachableServer): boolean =>
  deriveConnectBaseUrl(server.url) === DEFAULT_CONNECT_BASE_URL;

export async function requestServer(
  server: ReachableServer,
  path: string,
  signal: AbortSignal,
  init: RequestInit = {},
): Promise<Response> {
  const response = await fetch(`${server.url}/api/v1${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      ...init.headers,
      ...(server.machineCredential === undefined
        ? {}
        : { "x-bb-connect-machine": server.machineCredential }),
    },
    redirect: "manual",
    signal,
  });
  const { status } = response;
  if (status === 401 || status === 403 || (status >= 300 && status < 400)) {
    throw new SignInRequiredError("This server asks for a sign-in");
  }
  if (!response.ok) {
    throw new OtherServerError(
      `This server answered ${status}${answerMessage(await response.text())}`,
    );
  }
  return response;
}

async function readThreadPage(
  server: ReachableServer,
  archived: boolean,
  offset: number,
  signal: AbortSignal,
): Promise<RemoteThread[]> {
  const query = new URLSearchParams({
    archived: String(archived),
    hasParent: "false",
    limit: String(PAGE_SIZE),
    offset: String(offset),
  });
  const response = await requestServer(server, `/threads?${query}`, signal);
  return remoteThreadsSchema.parse(await response.json());
}

async function readAllThreads(
  server: ReachableServer,
  archived: boolean,
): Promise<RemoteThread[]> {
  const signal = requestDeadline();
  const threads = new Map<string, RemoteThread>();
  let page: RemoteThread[];
  let offset = 0;
  let knownCount: number;
  do {
    knownCount = threads.size;
    page = await readThreadPage(server, archived, offset, signal);
    for (const thread of page) threads.set(thread.id, thread);
    offset += PAGE_SIZE;
  } while (page.length === PAGE_SIZE && threads.size > knownCount);
  return [...threads.values()];
}

export const postToServer = (
  server: ReachableServer,
  path: string,
  body?: Record<string, unknown>,
): Promise<Response> =>
  requestServer(server, path, requestDeadline(), {
    method: "POST",
    ...(body === undefined
      ? {}
      : {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });

export function describeServerFailure(error: unknown): string {
  if (error instanceof OtherServerError) return error.message;
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return `No answer in ${REQUEST_TIMEOUT_SECONDS} seconds`;
  }
  if (error instanceof SyntaxError || error instanceof z.ZodError) {
    return "This address didn't answer like a bb server";
  }
  if (error instanceof TypeError && error.cause instanceof Error) {
    return `Couldn't connect: ${error.cause.message}`;
  }
  throw error;
}

export function otherServerThreadUrl(
  server: ReachableServer,
  thread: { id: string; projectId: string },
): string {
  const projectId = encodeURIComponent(thread.projectId);
  const threadId = encodeURIComponent(thread.id);
  return `${server.url}/projects/${projectId}/threads/${threadId}`;
}

function toOtherServerThread(
  server: ReachableServer,
  thread: RemoteThread,
): OtherServerThread {
  return {
    id: thread.id,
    title: experimental_threadDisplayTitle(thread),
    url: otherServerThreadUrl(server, thread),
    timestamp: thread.archivedAt ?? thread.latestAttentionAt,
    dot: remoteThreadDot(thread),
  };
}

export async function readOtherServerThreads(
  server: OtherServer,
  archived: boolean,
): Promise<OtherServerThreads> {
  const readAt = Date.now();
  if (server.error !== null) {
    return {
      error: server.error,
      needsPairingCode: false,
      readAt,
      threads: [],
    };
  }
  const { filter } = server;
  try {
    const threads = (await readAllThreads(server, archived))
      .filter(
        (thread) =>
          filter === null || containsValue(thread[filter.field], filter.value),
      )
      .map((thread) => toOtherServerThread(server, thread))
      .sort((a, b) => b.timestamp - a.timestamp);
    return { error: null, needsPairingCode: false, readAt, threads };
  } catch (error) {
    return {
      error: describeServerFailure(error),
      needsPairingCode:
        error instanceof SignInRequiredError && acceptsPairingCode(server),
      readAt,
      threads: [],
    };
  }
}
