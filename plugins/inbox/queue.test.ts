import { describe, expect, it } from "vitest";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { makeThread } from "./fixtures";
import {
  adjacentInboxThread,
  inboxQueue,
  inboxSections,
  mergedActiveThreads,
  moveProject,
  nextInboxStep,
  projectNeighbors,
  nextSnoozeWake,
} from "./queue";

const idle = (
  id: string,
  latestAttentionAt: number,
  extra: Partial<PluginSidebarThread> = {},
) =>
  makeThread({
    id,
    latestAttentionAt,
    experimental_lastUserMessageAt: 1,
    ...extra,
  });

const NOW = 1_000;

const ids = (threads: readonly { id: string }[]) =>
  threads.map((thread) => thread.id);

describe("inboxSections", () => {
  it("groups each section by project, ordering projects by their first thread", () => {
    const sections = inboxSections(
      [
        idle("bb-new", 40, { projectId: "bb" }),
        idle("haven-old", 10, { projectId: "haven" }),
        idle("bb-old", 20, { projectId: "bb" }),
        idle("haven-new", 30, { projectId: "haven" }),
      ],
      NOW,
    );
    expect(ids(sections.needsYou)).toEqual([
      "haven-old",
      "haven-new",
      "bb-old",
      "bb-new",
    ]);
  });

  it("orders project groups by bb's project order when given one", () => {
    const sections = inboxSections(
      [
        idle("haven-old", 10, { projectId: "haven" }),
        idle("bb-new", 40, { projectId: "bb" }),
        idle("other", 20, { projectId: "unknown" }),
      ],
      NOW,
      false,
      ["bb", "haven"],
    );
    expect(ids(sections.needsYou)).toEqual(["bb-new", "haven-old", "other"]);
  });

  it("lists every idle top-level thread as waiting, oldest first", () => {
    const sections = inboxSections(
      [
        idle("new", 30),
        idle("old", 10),
        idle("stopped", 20, { experimental_lastUserMessageAt: 25 }),
        idle("archived", 5, { archivedAt: 6 }),
        idle("child", 5, { parentThreadId: "old" }),
        idle("hidden", 5, { isHidden: true }),
      ],
      NOW,
    );
    expect(ids(sections.needsYou)).toEqual(["old", "stopped", "new"]);
    expect(ids(inboxQueue(sections))).toEqual(["old", "stopped", "new"]);
  });

  it("lists the newest thread first when asked, keeping pending questions on top", () => {
    const sections = inboxSections(
      [
        idle("old", 10),
        idle("new", 30),
        idle("asking", 5, { hasPendingInteraction: true }),
      ],
      NOW,
      true,
    );
    expect(ids(inboxQueue(sections))).toEqual(["asking", "new", "old"]);
  });

  it("merges waiting and working threads into one list by activity time", () => {
    const sections = inboxSections(
      [
        idle("waiting", 10),
        idle("running", 5, {
          status: "active",
          runtimeStatus: "active",
          updatedAt: 20,
        }),
        idle("later", 30),
      ],
      NOW,
    );
    expect(ids(mergedActiveThreads(sections, false, []))).toEqual([
      "waiting",
      "running",
      "later",
    ]);
    expect(ids(mergedActiveThreads(sections, true, []))).toEqual([
      "later",
      "running",
      "waiting",
    ]);
    expect(ids(inboxQueue(sections))).toEqual(["waiting", "later"]);
  });

  it("puts running agents under working and out of the queue", () => {
    const sections = inboxSections(
      [idle("running", 5, { status: "active", runtimeStatus: "active" })],
      NOW,
    );
    expect(ids(sections.working)).toEqual(["running"]);
    expect(inboxQueue(sections)).toEqual([]);
  });

  it("hides a snoozed thread until it wakes, then lists it as a new arrival", () => {
    const threads = [
      idle("snoozed", 10, { experimental_snoozedUntil: NOW + 50 }),
      idle("other", 20),
    ];
    const asleep = inboxSections(threads, NOW);
    expect(ids(asleep.snoozed)).toEqual(["snoozed"]);
    expect(ids(inboxQueue(asleep))).toEqual(["other"]);
    expect(nextSnoozeWake(threads, NOW)).toBe(NOW + 50);

    const awake = inboxSections(threads, NOW + 50);
    expect(awake.snoozed).toEqual([]);
    expect(ids(inboxQueue(awake))).toEqual(["other", "snoozed"]);
  });

  it("shows a pending question even while snoozed", () => {
    const sections = inboxSections(
      [
        idle("blocked", 10, {
          experimental_snoozedUntil: NOW + 50,
          experimental_incognito: false,
          hasPendingInteraction: true,
        }),
      ],
      NOW,
    );
    expect(ids(sections.needsYou)).toEqual(["blocked"]);
    expect(sections.snoozed).toEqual([]);
  });

  it("lists pending questions before idle threads", () => {
    const sections = inboxSections(
      [idle("idle", 5), idle("asking", 10, { hasPendingInteraction: true })],
      NOW,
    );
    expect(ids(sections.needsYou)).toEqual(["asking", "idle"]);
  });

  it("asks for an answer when a live child thread waits on one", () => {
    const sections = inboxSections(
      [
        idle("parent", 10, { experimental_lastUserMessageAt: 20 }),
        idle("child", 15, {
          parentThreadId: "parent",
          hasPendingInteraction: true,
        }),
      ],
      NOW,
    );
    expect(ids(sections.needsYou)).toEqual(["parent"]);
  });
});

describe("nextInboxStep", () => {
  const queue = [idle("a", 10), idle("b", 20)];

  it("opens the oldest thread from a blank tab", () => {
    expect(nextInboxStep(queue, null, undefined, false)).toEqual({
      kind: "open",
      thread: queue[0],
    });
  });

  it("stays while the shown thread still needs a reply", () => {
    expect(nextInboxStep(queue, "b", "b", false)).toEqual({ kind: "stay" });
  });

  it("advances once the shown thread was replied to or archived", () => {
    expect(nextInboxStep(queue.slice(1), "a", "a", false)).toEqual({
      kind: "open",
      thread: queue[1],
    });
    expect(nextInboxStep(queue.slice(1), null, "a", false)).toEqual({
      kind: "open",
      thread: queue[1],
    });
  });

  it("keeps a composer holding a draft or opened on request when a thread arrives", () => {
    expect(nextInboxStep(queue, null, null, true)).toEqual({ kind: "stay" });
    expect(nextInboxStep(queue, null, "a", true)).toEqual({ kind: "stay" });
  });

  it("finishes when the last thread leaves the queue", () => {
    expect(nextInboxStep([], "a", "a", false)).toEqual({ kind: "done" });
    expect(nextInboxStep([], null, null, false)).toEqual({ kind: "stay" });
  });

  it("leaves a thread the user opened by hand alone", () => {
    expect(nextInboxStep(queue, "elsewhere", "a", false)).toEqual({
      kind: "stay",
    });
  });

  it("moves on from a composer an archive left behind while threads still wait", () => {
    expect(nextInboxStep(queue, null, "a", false)).toEqual({
      kind: "open",
      thread: queue[0],
    });
  });
});

describe("adjacentInboxThread", () => {
  const queue = [idle("a", 10), idle("b", 20), idle("c", 30)];

  it("wraps around both ends of the queue", () => {
    expect(adjacentInboxThread(queue, "c", 1)?.id).toBe("a");
    expect(adjacentInboxThread(queue, "a", -1)?.id).toBe("c");
    expect(adjacentInboxThread(queue, "a", 1)?.id).toBe("b");
  });

  it("enters the queue at its first or last thread from outside it", () => {
    expect(adjacentInboxThread(queue, null, 1)?.id).toBe("a");
    expect(adjacentInboxThread(queue, "elsewhere", -1)?.id).toBe("c");
  });

  it("stays put when the shown thread is the only one", () => {
    expect(adjacentInboxThread(queue.slice(0, 1), "a", 1)).toBeUndefined();
    expect(adjacentInboxThread([], null, 1)).toBeUndefined();
  });
});

describe("moveProject", () => {
  it("drops a project after a target below it and before a target above it", () => {
    expect(moveProject(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(moveProject(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
  });

  it("names the neighbors the server places the project between", () => {
    expect(projectNeighbors(["b", "a", "c"], "a")).toEqual({
      previousProjectId: "b",
      nextProjectId: "c",
    });
    expect(projectNeighbors(["a", "b"], "a")).toEqual({
      previousProjectId: null,
      nextProjectId: "b",
    });
  });
});
