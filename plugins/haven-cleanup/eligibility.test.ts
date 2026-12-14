import { describe, expect, it } from "vitest";
import { STALE_AFTER_MS, isIsolationWorktree, verdict, type ScannedWorktree } from "./eligibility.js";

const roots = ["/r/haven/.claude/worktrees", "/r/bb/.claude/worktrees"];
const now = 2_000_000_000_000;
const clean: ScannedWorktree = {
  path: "/r/bb/.claude/worktrees/x",
  branch: "x",
  locked: false,
  changedFileCount: 0,
  unsavedCommitCount: 0,
};
const recent = now - 1000;
const old = now - STALE_AFTER_MS - 1000;

describe("isIsolationWorktree", () => {
  it("accepts direct children of the roots only", () => {
    expect(isIsolationWorktree("/r/bb/.claude/worktrees/x", roots)).toBe(true);
    expect(isIsolationWorktree("/r/bb/.claude/worktrees/x/y", roots)).toBe(false);
    expect(isIsolationWorktree("/r/bb/.claude/worktrees", roots)).toBe(false);
    expect(isIsolationWorktree("/r/.trees/haven-x", roots)).toBe(false);
    expect(isIsolationWorktree("/r/other/.claude/worktrees/x", roots)).toBe(false);
  });
});

describe("verdict", () => {
  it.each([
    [{ lastCommitAt: recent, prStates: ["MERGED"] }, true, "pr-merged"],
    [{ lastCommitAt: recent, prStates: ["CLOSED"] }, true, "pr-closed"],
    [{ lastCommitAt: old, prStates: ["CLOSED", "OPEN"] }, false, "PR open"],
    [{ lastCommitAt: old, prStates: [] }, true, "stale"],
    [{ lastCommitAt: recent, prStates: [] }, false, "recent commit"],
    [{ lastCommitAt: old, prStates: null }, false, "PR lookup failed"],
  ])("%j -> %s %s", (facts, eligible, reason) => {
    expect(verdict(clean, facts, now)).toEqual({ eligible, reason });
  });

  it.each([
    [{ locked: true }, "locked"],
    [{ changedFileCount: 2 }, "uncommitted changes"],
    [{ changedFileCount: null }, "uncommitted changes"],
    [{ unsavedCommitCount: 1 }, "commits on no branch"],
  ])("keeps a dirty worktree with a merged PR: %j", (dirt, reason) => {
    expect(verdict({ ...clean, ...dirt }, { lastCommitAt: old, prStates: ["MERGED"] }, now)).toEqual({
      eligible: false,
      reason,
    });
  });
});
