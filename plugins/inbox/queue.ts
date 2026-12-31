import {
  experimental_resolveThreadStatus,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";

const SIDE_CHAT_PLUGIN_ID = "side-chat";

export type ThreadDot = "working" | "done" | "waiting" | "failed" | "draft";

export type ThreadDescendants = (threadId: string) => PluginSidebarThread[];

export interface InboxSections {
  needsYou: PluginSidebarThread[];
  working: PluginSidebarThread[];
  snoozed: PluginSidebarThread[];
}

export type InboxStep =
  | { kind: "stay" }
  | { kind: "open"; thread: PluginSidebarThread }
  | { kind: "done" };

function countsTowardParentStatus(thread: PluginSidebarThread): boolean {
  return (
    thread.archivedAt === null &&
    !(thread.isHidden && thread.originPluginId === SIDE_CHAT_PLUGIN_ID)
  );
}

export function liveThreadDescendants(
  threads: Iterable<PluginSidebarThread>,
): ThreadDescendants {
  const childrenByParentId = new Map<string, PluginSidebarThread[]>();
  for (const thread of threads) {
    if (thread.parentThreadId === null || !countsTowardParentStatus(thread))
      continue;
    const siblings = childrenByParentId.get(thread.parentThreadId);
    if (siblings === undefined)
      childrenByParentId.set(thread.parentThreadId, [thread]);
    else siblings.push(thread);
  }
  return (threadId) => {
    const descendants: PluginSidebarThread[] = [];
    const seen = new Set([threadId]);
    const pending = [threadId];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      for (const child of childrenByParentId.get(id) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        descendants.push(child);
        pending.push(child.id);
      }
    }
    return descendants;
  };
}

export function threadDot(
  thread: PluginSidebarThread,
  descendants: ThreadDescendants,
): ThreadDot | null {
  const status = experimental_resolveThreadStatus({
    thread,
    hiddenThreads: descendants(thread.id),
    hasUnsubmittedDraft: false,
    rowStatus: null,
  });
  if (status.indicator === "waiting-for-input") return "waiting";
  if (status.indicator === "unread-error") return "failed";
  if (status.indicator === "queued-failed") return "failed";
  if (status.isWorking) return "working";
  if (status.indicator === "unread-success") return "done";
  return null;
}

export function isSnoozed(thread: PluginSidebarThread, now: number): boolean {
  return (
    thread.experimental_snoozedUntil !== null &&
    thread.experimental_snoozedUntil > now
  );
}

export function arrivedAt(thread: PluginSidebarThread): number {
  return Math.max(
    thread.latestAttentionAt,
    thread.experimental_snoozedUntil ?? 0,
  );
}

function chronological(
  timeOf: (thread: PluginSidebarThread) => number,
  newestFirst: boolean,
): (a: PluginSidebarThread, b: PluginSidebarThread) => number {
  const direction = newestFirst ? -1 : 1;
  return (a, b) => direction * (timeOf(a) - timeOf(b));
}

export function inboxSections(
  threads: readonly PluginSidebarThread[],
  now: number,
  newestFirst = false,
  projectOrder: readonly string[] = [],
): InboxSections {
  const projectOrdered = (sorted: readonly PluginSidebarThread[]) =>
    orderByProject(sorted, projectOrder);
  const byArrival = chronological(arrivedAt, newestFirst);
  const descendants = liveThreadDescendants(threads);
  const needsAnswer: PluginSidebarThread[] = [];
  const idle: PluginSidebarThread[] = [];
  const sections: InboxSections = { needsYou: [], working: [], snoozed: [] };
  for (const thread of threads) {
    if (
      thread.parentThreadId !== null ||
      thread.archivedAt !== null ||
      thread.isHidden
    ) {
      continue;
    }
    const dot = threadDot(thread, descendants);
    if (dot === "waiting") needsAnswer.push(thread);
    else if (isSnoozed(thread, now)) sections.snoozed.push(thread);
    else if (dot === "working") sections.working.push(thread);
    else idle.push(thread);
  }
  return {
    needsYou: projectOrdered([
      ...needsAnswer.sort(byArrival),
      ...idle.sort(byArrival),
    ]),
    working: projectOrdered(
      sections.working.sort((a, b) => b.updatedAt - a.updatedAt),
    ),
    snoozed: projectOrdered(
      sections.snoozed.sort(
        (a, b) =>
          (a.experimental_snoozedUntil ?? 0) -
          (b.experimental_snoozedUntil ?? 0),
      ),
    ),
  };
}

export function mergedActiveThreads(
  sections: InboxSections,
  newestFirst: boolean,
  projectOrder: readonly string[],
): PluginSidebarThread[] {
  const working = new Set(sections.working);
  const activityAt = (thread: PluginSidebarThread) =>
    working.has(thread) ? thread.updatedAt : arrivedAt(thread);
  return orderByProject(
    [...sections.needsYou, ...sections.working].sort(
      chronological(activityAt, newestFirst),
    ),
    projectOrder,
  );
}

export interface ProjectGroup {
  projectId: string;
  threads: PluginSidebarThread[];
}

export function groupByProject(
  threads: readonly PluginSidebarThread[],
): ProjectGroup[] {
  const groups = new Map<string, PluginSidebarThread[]>();
  for (const thread of threads) {
    const group = groups.get(thread.projectId);
    if (group === undefined) groups.set(thread.projectId, [thread]);
    else group.push(thread);
  }
  return [...groups].map(([projectId, grouped]) => ({
    projectId,
    threads: grouped,
  }));
}

function orderByProject(
  threads: readonly PluginSidebarThread[],
  projectOrder: readonly string[],
): PluginSidebarThread[] {
  const rank = (projectId: string) => {
    const index = projectOrder.indexOf(projectId);
    return index === -1 ? projectOrder.length : index;
  };
  return groupByProject(threads)
    .sort((a, b) => rank(a.projectId) - rank(b.projectId))
    .flatMap((group) => group.threads);
}

export function moveProject(
  projectIds: readonly string[],
  movedProjectId: string,
  targetProjectId: string,
): string[] {
  const moved = projectIds.filter((id) => id !== movedProjectId);
  const targetIndex = moved.indexOf(targetProjectId);
  const movingDown =
    projectIds.indexOf(movedProjectId) < projectIds.indexOf(targetProjectId);
  moved.splice(movingDown ? targetIndex + 1 : targetIndex, 0, movedProjectId);
  return moved;
}

export function projectNeighbors(
  projectIds: readonly string[],
  projectId: string,
): { previousProjectId: string | null; nextProjectId: string | null } {
  const index = projectIds.indexOf(projectId);
  return {
    previousProjectId: projectIds[index - 1] ?? null,
    nextProjectId: projectIds[index + 1] ?? null,
  };
}

export function inboxQueue(sections: InboxSections): PluginSidebarThread[] {
  return sections.needsYou;
}

export function nextSnoozeWake(
  threads: readonly PluginSidebarThread[],
  now: number,
): number | null {
  let next: number | null = null;
  for (const thread of threads) {
    const until = thread.experimental_snoozedUntil;
    if (until !== null && until > now && (next === null || until < next)) {
      next = until;
    }
  }
  return next;
}

export function nextInboxStep(
  queue: readonly PluginSidebarThread[],
  shownThreadId: string | null,
  trackedThreadId: string | null | undefined,
  keepComposer: boolean,
): InboxStep {
  if (shownThreadId === null && keepComposer) return { kind: "stay" };
  if (shownThreadId !== null && queue.some((t) => t.id === shownThreadId)) {
    return { kind: "stay" };
  }
  if (shownThreadId !== null && trackedThreadId !== shownThreadId) {
    return { kind: "stay" };
  }
  const head = queue[0];
  if (head !== undefined) return { kind: "open", thread: head };
  return shownThreadId === null ? { kind: "stay" } : { kind: "done" };
}

export function adjacentInboxThread(
  queue: readonly PluginSidebarThread[],
  shownThreadId: string | null,
  step: -1 | 1,
): PluginSidebarThread | undefined {
  const index = queue.findIndex((thread) => thread.id === shownThreadId);
  const next =
    index === -1
      ? queue.at(step === 1 ? 0 : -1)
      : queue[(index + step + queue.length) % queue.length];
  return next?.id === shownThreadId ? undefined : next;
}

const HOUR_MS = 60 * 60 * 1000;
const TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const DAY_FORMAT = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

function dayIndex(at: number): number {
  const date = new Date(at);
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) /
      (24 * HOUR_MS),
  );
}

export function formatSnoozeWake(until: number, now: number): string {
  const time = TIME_FORMAT.format(until);
  const days = dayIndex(until) - dayIndex(now);
  if (days === 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  if (days < 7) return `${DAY_FORMAT.format(until)} ${time}`;
  return `${DATE_FORMAT.format(until)} ${time}`;
}
