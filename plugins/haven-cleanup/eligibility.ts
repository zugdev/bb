export const STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

export interface ScannedWorktree {
  path: string;
  branch: string | null;
  locked: boolean;
  changedFileCount: number | null;
  unsavedCommitCount: number | null;
}

export interface WorktreeFacts {
  lastCommitAt: number | null;
  prStates: string[] | null;
}

export type Verdict =
  | { eligible: true; reason: "pr-merged" | "pr-closed" | "stale" }
  | { eligible: false; reason: string };

export function isIsolationWorktree(path: string, roots: readonly string[]): boolean {
  return (
    !path.split("/").includes(".trees") &&
    roots.some((root) => path.startsWith(`${root}/`) && !path.slice(root.length + 1).includes("/"))
  );
}

export function verdict(worktree: ScannedWorktree, facts: WorktreeFacts, now: number): Verdict {
  if (worktree.locked) return { eligible: false, reason: "locked" };
  if (worktree.changedFileCount !== 0) return { eligible: false, reason: "uncommitted changes" };
  if (worktree.unsavedCommitCount !== 0) return { eligible: false, reason: "commits on no branch" };
  if (facts.prStates === null) return { eligible: false, reason: "PR lookup failed" };
  if (facts.prStates.includes("OPEN")) return { eligible: false, reason: "PR open" };
  if (facts.prStates.includes("MERGED")) return { eligible: true, reason: "pr-merged" };
  if (facts.prStates.includes("CLOSED")) return { eligible: true, reason: "pr-closed" };
  if (facts.lastCommitAt === null) return { eligible: false, reason: "no commit date" };
  if (now - facts.lastCommitAt < STALE_AFTER_MS) return { eligible: false, reason: "recent commit" };
  return { eligible: true, reason: "stale" };
}
