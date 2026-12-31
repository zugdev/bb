import type { ThreadListEntry } from "@bb/domain";
import { cn } from "@bb/shared-ui/lib/utils";
import { useSidebarNavigation } from "@/hooks/queries/sidebar-navigation-query";
import { usePromptDraftInputThreadIds } from "@/hooks/usePromptDraftStorage";
import { threadEntryMapFor } from "@/lib/sidebar-thread-entries";
import {
  threadDot,
  liveThreadDescendants,
  NO_THREAD_DESCENDANTS,
  type ThreadDot,
  type ThreadDescendants,
} from "@/components/thread/thread-dot";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";

const STATUS_DOTS: Record<ThreadDot, { className: string; label: string }> = {
  working: { className: "bg-muted-foreground", label: "Working" },
  done: { className: "bg-success", label: "Finished, unread" },
  waiting: { className: "bg-warning", label: "Waiting for you" },
  failed: { className: "bg-destructive", label: "Failed" },
  draft: { className: "bg-muted-foreground/40", label: "Unsent draft" },
};

const DOT_PRIORITY: readonly ThreadDot[] = [
  "waiting",
  "failed",
  "working",
  "done",
  "draft",
];

export function mostUrgentThreadDot(
  dots: readonly (ThreadDot | null)[],
): ThreadDot | null {
  return DOT_PRIORITY.find((dot) => dots.includes(dot)) ?? null;
}

export function ThreadStatusDot({
  dot,
  className,
}: {
  dot: ThreadDot | null;
  className?: string;
}) {
  if (dot === null) return null;
  const { className: colorClassName, label } = STATUS_DOTS[dot];
  return (
    <span
      role="img"
      aria-label={label}
      className={cn("relative inline-flex size-2 shrink-0", className)}
    >
      {dot === "working" ? (
        <ActivityMotion
          motion="pulse"
          className={cn(
            "absolute inset-0 rounded-full opacity-60",
            colorClassName,
          )}
        />
      ) : null}
      <span className={cn("relative size-2 rounded-full", colorClassName)} />
    </span>
  );
}

const descendantsByEntries = new WeakMap<
  ReadonlyMap<string, ThreadListEntry>,
  ThreadDescendants
>();

function threadDescendantsFor(
  entries: ReadonlyMap<string, ThreadListEntry>,
): ThreadDescendants {
  if (entries.size === 0) return NO_THREAD_DESCENDANTS;
  let descendants = descendantsByEntries.get(entries);
  if (descendants === undefined) {
    descendants = liveThreadDescendants(entries.values());
    descendantsByEntries.set(entries, descendants);
  }
  return descendants;
}

export function useThreadEntriesById(): ReadonlyMap<string, ThreadListEntry> {
  return threadEntryMapFor(useSidebarNavigation().data);
}

export function useThreadDots(
  threadIds: readonly string[],
): (ThreadDot | null)[] {
  const entries = useThreadEntriesById();
  const threads = threadIds.flatMap((id) => entries.get(id) ?? []);
  const draftThreadIds = usePromptDraftInputThreadIds(threads);
  const descendants = threadDescendantsFor(entries);
  return threadIds.map((id) => {
    const entry = entries.get(id);
    return entry === undefined
      ? null
      : threadDot(entry, descendants, draftThreadIds.has(id));
  });
}

export function useThreadDot(threadId: string | null): ThreadDot | null {
  return useThreadDots(threadId === null ? [] : [threadId])[0] ?? null;
}
