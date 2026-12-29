import { experimental_threadDisplayTitle } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type {
  OtherServerThread,
  OtherServerThreads,
} from "./other-servers-contract";

const PAGE_SIZE = 1_000;
const READ_TIMEOUT_SECONDS = 30;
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
  | { name: string; error: null; url: string; filter: FieldFilter | null };

type ReachableServer = Extract<OtherServer, { error: null }>;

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
  }),
);

type RemoteThread = z.infer<typeof remoteThreadsSchema>[number];

class OtherServerError extends Error {}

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

function remoteThreadDot(thread: RemoteThread): OtherServerThread["dot"] {
  const isUnread = (thread.lastReadAt ?? 0) < thread.latestAttentionAt;
  if (isUnread && thread.status === "error") return "failed";
  if (thread.hasPendingInteraction) return "waiting";
  if (RUNNING_STATUSES.has(thread.runtime.displayStatus)) return "working";
  if (isUnread && thread.status === "idle") return "done";
  return null;
}

async function readThreadPage(
  serverUrl: string,
  offset: number,
  signal: AbortSignal,
): Promise<RemoteThread[]> {
  const query = new URLSearchParams({
    archived: "false",
    hasParent: "false",
    limit: String(PAGE_SIZE),
    offset: String(offset),
  });
  const response = await fetch(`${serverUrl}/api/v1/threads?${query}`, {
    headers: { accept: "application/json" },
    redirect: "manual",
    signal,
  });
  const { status } = response;
  if (status === 401 || status === 403 || (status >= 300 && status < 400)) {
    throw new OtherServerError("This server asks for a sign-in");
  }
  if (!response.ok)
    throw new OtherServerError(`This server answered ${status}`);
  return remoteThreadsSchema.parse(await response.json());
}

async function readOpenThreads(serverUrl: string): Promise<RemoteThread[]> {
  const signal = AbortSignal.timeout(READ_TIMEOUT_SECONDS * 1_000);
  const threads = new Map<string, RemoteThread>();
  let page: RemoteThread[];
  let offset = 0;
  let knownCount: number;
  do {
    knownCount = threads.size;
    page = await readThreadPage(serverUrl, offset, signal);
    for (const thread of page) threads.set(thread.id, thread);
    offset += PAGE_SIZE;
  } while (page.length === PAGE_SIZE && threads.size > knownCount);
  return [...threads.values()];
}

function describeReadFailure(error: unknown): string {
  if (error instanceof OtherServerError) return error.message;
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return `No answer in ${READ_TIMEOUT_SECONDS} seconds`;
  }
  if (error instanceof SyntaxError || error instanceof z.ZodError) {
    return "The answer isn't a bb thread list";
  }
  if (error instanceof TypeError && error.cause instanceof Error) {
    return `Couldn't connect: ${error.cause.message}`;
  }
  throw error;
}

function toOtherServerThread(
  server: ReachableServer,
  thread: RemoteThread,
): OtherServerThread {
  const projectId = encodeURIComponent(thread.projectId);
  const threadId = encodeURIComponent(thread.id);
  return {
    id: thread.id,
    title: experimental_threadDisplayTitle(thread),
    url: `${server.url}/projects/${projectId}/threads/${threadId}`,
    arrivedAt: thread.latestAttentionAt,
    dot: remoteThreadDot(thread),
  };
}

export async function readOtherServerThreads(
  server: OtherServer,
): Promise<OtherServerThreads> {
  const readAt = Date.now();
  if (server.error !== null) {
    return { error: server.error, readAt, threads: [] };
  }
  const { filter, url } = server;
  try {
    const threads = (await readOpenThreads(url))
      .filter(
        (thread) =>
          filter === null || containsValue(thread[filter.field], filter.value),
      )
      .map((thread) => toOtherServerThread(server, thread))
      .sort((a, b) => b.arrivedAt - a.arrivedAt);
    return { error: null, readAt, threads };
  } catch (error) {
    return { error: describeReadFailure(error), readAt, threads: [] };
  }
}
