import { describe, expect, it } from "vitest";
import { collectPaneThreadIds, dispatchPrompt } from "./scope.js";

describe("collectPaneThreadIds", () => {
  it("collects every thread pane in a nested split once, in order", () => {
    const layout = {
      root: {
        type: "split",
        dir: "row",
        sizes: [50, 50],
        children: [
          {
            type: "pane",
            paneId: "pane-1",
            content: { kind: "thread", projectId: "p", threadId: "thr_a" },
          },
          {
            type: "split",
            dir: "col",
            sizes: [50, 50],
            children: [
              {
                type: "pane",
                paneId: "pane-2",
                content: { kind: "new-thread" },
              },
              {
                type: "pane",
                paneId: "pane-3",
                content: { kind: "thread", projectId: "p", threadId: "thr_b" },
              },
              {
                type: "pane",
                paneId: "pane-4",
                content: { kind: "thread", projectId: "p", threadId: "thr_a" },
              },
            ],
          },
        ],
      },
      focusedPaneId: "pane-1",
    };
    expect(collectPaneThreadIds(layout)).toEqual(["thr_a", "thr_b"]);
    expect(collectPaneThreadIds(null)).toEqual([]);
  });
});

describe("dispatchPrompt", () => {
  const now = Date.UTC(2026, 11, 21);
  const thread = {
    title: "Checkout",
    status: "idle",
    projectId: "proj_a",
    environmentId: null,
    updatedAt: Date.UTC(2026, 11, 1),
  };

  it("lists snoozed threads and projects with no open threads", () => {
    const prompt = dispatchPrompt(
      "Keep going",
      [
        { id: "proj_a", name: "mercado", path: "/code/mercado" },
        { id: "proj_b", name: "solvit", path: null },
      ],
      [
        { ...thread, id: "thr_snoozed", snoozedUntil: now + 1 },
        { ...thread, id: "thr_returned", snoozedUntil: now - 1 },
      ],
      now,
    );
    expect(prompt).toContain("<request>\nKeep going\n</request>");
    expect(prompt).toContain(
      "## mercado (proj_a, /code/mercado)\n- thr_snoozed [idle, snoozed] Checkout (last active 2026-12-01)\n- thr_returned [idle] Checkout",
    );
    expect(prompt).toContain("## solvit (proj_b)\nNo open threads.");
  });
});
