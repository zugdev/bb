export const URGENCY_LABELS = [
  "Needs an answer",
  "Failed",
  "Asked you",
  "Done",
] as const;

export type Urgency = 0 | 1 | 2 | 3;

export function urgencyOf(indicator: string, asksQuestion: boolean): Urgency {
  if (indicator === "waiting-for-input") return 0;
  if (indicator === "unread-error" || indicator === "queued-failed") return 1;
  return asksQuestion ? 2 : 3;
}

export interface Ranked<T> {
  item: T;
  projectId: string;
  urgency: Urgency;
  waitingSince: number;
}

export interface ProjectGroup<T> {
  projectId: string;
  entries: Ranked<T>[];
}

function compareRanked<T>(a: Ranked<T>, b: Ranked<T>): number {
  return a.urgency - b.urgency || a.waitingSince - b.waitingSince;
}

export function groupByProject<T>(
  ranked: readonly Ranked<T>[],
): ProjectGroup<T>[] {
  const groups = new Map<string, Ranked<T>[]>();
  for (const entry of [...ranked].sort(compareRanked)) {
    const entries = groups.get(entry.projectId);
    if (entries === undefined) groups.set(entry.projectId, [entry]);
    else entries.push(entry);
  }
  return [...groups].map(([projectId, entries]) => ({ projectId, entries }));
}
