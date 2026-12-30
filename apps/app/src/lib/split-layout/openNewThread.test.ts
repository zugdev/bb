import { createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";
import {
  hasSingleUseRootComposeTargetState,
  readRootComposeEnvironmentTargetFromLocationState,
  shouldStartComposingFromLocationState,
} from "@/views/RootComposeView";
import { readThreadCreationPlacement } from "@/lib/thread-creation-placement";
import { splitLayoutAtom } from "./atoms";
import { openNewThread } from "./openNewThread";
import { isOwnedTab, openOwnedTabAtom, splitTabsAtom } from "./tabs";
import {
  countPanes,
  findPaneByContent,
  MAX_PANES,
  type SplitLayout,
} from "./index";

function threadPane(index: number) {
  return {
    type: "pane" as const,
    paneId: `pane-${index}`,
    content: {
      kind: "thread" as const,
      projectId: "project-1",
      threadId: `thread-${index}`,
    },
  };
}

function rowOf(panes: SplitLayout["root"][]): SplitLayout {
  return {
    root: {
      type: "split",
      dir: "row",
      sizes: panes.map(() => 1 / panes.length),
      children: panes,
    },
    focusedPaneId: "pane-1",
  };
}

function open(
  layout: SplitLayout | null,
  options: Partial<Parameters<typeof openNewThread>[0]> = {},
) {
  const store = createStore();
  store.set(splitLayoutAtom, layout);
  const navigate = vi.fn();
  openNewThread({ navigate, store, isCompact: false, split: true, ...options });
  return {
    navigate,
    layout: store.get(splitLayoutAtom),
    tabs: store.get(splitTabsAtom).tabs,
  };
}

describe("openNewThread", () => {
  it("focuses the open New thread pane and replaces history instead of opening a second one", () => {
    const start = rowOf([
      threadPane(1),
      { type: "pane", paneId: "pane-2", content: { kind: "new-thread" } },
    ]);
    const { navigate, layout } = open(start, { focusPrompt: true });
    expect(layout?.root).toBe(start.root);
    expect(layout?.focusedPaneId).toBe("pane-2");
    expect(navigate).toHaveBeenCalledWith("/", {
      replace: true,
      state: { focusPrompt: true },
    });
  });

  it("replaces the focused pane at the pane cap", () => {
    const start = rowOf(
      Array.from({ length: MAX_PANES }, (_, index) => threadPane(index + 1)),
    );
    const { layout } = open(start);
    expect(countPanes(layout!.root)).toBe(MAX_PANES);
    expect(
      findPaneByContent(layout!.root, { kind: "new-thread" })?.paneId,
    ).toBe("pane-1");
  });

  it("reuses the current view on a compact viewport", () => {
    const start = rowOf([threadPane(1), threadPane(2)]);
    const { navigate, layout, tabs } = open(start, {
      isCompact: true,
      split: false,
    });
    expect(layout).toBe(start);
    expect(tabs).toHaveLength(1);
    expect(navigate).toHaveBeenCalledWith("/", {});
  });

  it("opens a tab in the chosen project and keeps the threads shown in the old one", () => {
    const start = rowOf([threadPane(1), threadPane(2)]);
    const { navigate, layout, tabs } = open(start, {
      split: false,
      projectId: "project-2",
    });
    expect(tabs.map((tab) => tab.layout)).toEqual([start, layout]);
    expect(tabs[1]?.projectId).toBe("project-2");
    expect(layout?.root).toMatchObject({ content: { kind: "new-thread" } });
    expect(navigate).toHaveBeenCalledWith("/", {});
  });

  it("stays in a tab that already shows a New thread pane", () => {
    const start = rowOf([
      threadPane(1),
      { type: "pane", paneId: "pane-2", content: { kind: "new-thread" } },
    ]);
    for (const layout of [null, start]) {
      expect(open(layout, { split: false }).tabs).toHaveLength(1);
    }
  });

  it("leaves a plugin's own tab for a regular one", () => {
    for (const isCompact of [true, false]) {
      const store = createStore();
      store.set(splitLayoutAtom, rowOf([threadPane(1), threadPane(2)]));
      store.set(openOwnedTabAtom, {
        owner: {
          kind: "panel",
          panel: { pluginId: "inbox", panelPath: "inbox" },
        },
        content: threadPane(3).content,
      });
      openNewThread({ navigate: vi.fn(), store, isCompact });
      const { tabs, activeTabId } = store.get(splitTabsAtom);
      const active = tabs.find((tab) => tab.id === activeTabId);
      expect(tabs).toHaveLength(isCompact ? 2 : 3);
      expect(active !== undefined && isOwnedTab(active)).toBe(false);
      expect(
        findPaneByContent(store.get(splitLayoutAtom)!.root, {
          kind: "new-thread",
        }),
      ).not.toBeNull();
    }
  });

  it("hands the New thread screen an environment, placement and focus it acts on once", () => {
    const { navigate } = open(null, {
      environmentId: "env_1",
      placement: { sectionId: "sec_a", pinned: true },
      focusPrompt: true,
      hostId: "  ",
    });
    const state: unknown = navigate.mock.calls[0]?.[1]?.state;
    expect(readRootComposeEnvironmentTargetFromLocationState(state)).toEqual({
      kind: "reuse",
      environmentId: "env_1",
    });
    expect(readThreadCreationPlacement(state)).toEqual({
      sectionId: "sec_a",
      pinned: true,
    });
    expect(shouldStartComposingFromLocationState(state)).toBe(true);
    expect(hasSingleUseRootComposeTargetState(state)).toBe(true);
  });
});
