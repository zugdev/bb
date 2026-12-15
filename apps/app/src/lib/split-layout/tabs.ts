import { atom, type Setter, type useStore } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { z } from "zod";
import { isPromptDraftEmpty } from "@bb/client-core";
import {
  getPromptDraftAccessor,
  type PromptDraftScope,
} from "@/hooks/usePromptDraftStorage";
import { createTabScopedStorage } from "@/lib/browser-storage";
import { PERSONAL_PROJECT_ID } from "@bb/domain";
import { rootComposeProjectIdAtom } from "@/lib/root-compose-selection";
import { getThreadLocationPath } from "@/lib/route-paths";
import {
  closePanesForThreadsAtom,
  type ClosePanesForThreadsResult,
  maximizedPaneIdAtom,
  splitLayoutAtom,
} from "./atoms";
import {
  MAX_PANES,
  countPanes,
  findPane,
  findPaneByContent,
  findPaneByThread,
  isSamePaneContent,
  listPanes,
  removePane,
  replacePaneContent,
  setFocus,
  splitPane,
} from "./ops";
import { splitLayoutSchema } from "./persistence";
import type { PaneContent, SplitLayout, SplitSide } from "./types";

export const SPLIT_TABS_STORAGE_KEY = "bb.splitTabs";
const MAX_CLOSED_SPLIT_ITEMS = 20;
const FIRST_TAB_ID = "tab-1";

export interface SplitTabPanel {
  pluginId: string;
  panelPath: string;
}

export type SplitTabOwner = { kind: "panel"; panel: SplitTabPanel };

const INBOX_PLUGIN_PANEL: SplitTabPanel = {
  pluginId: "inbox",
  panelPath: "inbox",
};

export interface SplitTab {
  id: string;
  layout: SplitLayout | null;
  projectId: string | null;
  name: string | null;
  panel?: SplitTabPanel;
}

export interface SplitTabsState {
  tabs: SplitTab[];
  activeTabId: string;
}

export type ClosedSplitItem =
  | { kind: "pane"; content: PaneContent }
  | {
      kind: "tab";
      layout: SplitLayout | null;
      projectId: string | null;
      name: string | null;
      owner: SplitTabOwner | null;
    };

const INITIAL_SPLIT_TABS: SplitTabsState = {
  tabs: [{ id: FIRST_TAB_ID, layout: null, projectId: null, name: null }],
  activeTabId: FIRST_TAB_ID,
};

const splitTabsStateSchema = z
  .object({
    tabs: z
      .array(
        z
          .object({
            id: z.string().min(1),
            layout: splitLayoutSchema.nullable(),
            projectId: z.string().min(1).nullable().default(null),
            name: z.string().min(1).nullable().default(null),
            kind: z.enum(["inbox", "focus"]).optional(),
            panel: z
              .object({
                pluginId: z.string().min(1),
                panelPath: z.string().min(1),
              })
              .strict()
              .optional(),
          })
          .strict()
          .transform(({ kind, panel, ...tab }): SplitTab => {
            const owner = kind === undefined ? panel : INBOX_PLUGIN_PANEL;
            return owner === undefined ? tab : { ...tab, panel: owner };
          }),
      )
      .min(1),
    activeTabId: z.string().min(1),
  })
  .strict()
  .refine((state) => state.tabs.some((tab) => tab.id === state.activeTabId));

export function parseSplitTabsState(
  storedValue: string | null,
): SplitTabsState {
  if (storedValue === null || storedValue === "") return INITIAL_SPLIT_TABS;
  try {
    const result = splitTabsStateSchema.safeParse(JSON.parse(storedValue));
    return result.success
      ? dropDuplicateOwnedTabs(result.data)
      : INITIAL_SPLIT_TABS;
  } catch {
    return INITIAL_SPLIT_TABS;
  }
}

export function tabOwner(tab: SplitTab): SplitTabOwner | null {
  return tab.panel === undefined ? null : { kind: "panel", panel: tab.panel };
}

function ownerKey(owner: SplitTabOwner | null): string | null {
  if (owner === null) return null;
  return `panel:${owner.panel.pluginId}/${owner.panel.panelPath}`;
}

export function isOwnedTab(tab: SplitTab): boolean {
  return tab.panel !== undefined;
}

function withOwner(tab: SplitTab, owner: SplitTabOwner): SplitTab {
  return { ...tab, panel: owner.panel };
}

function findOwnedTab(
  tabs: readonly SplitTab[],
  owner: SplitTabOwner,
): SplitTab | undefined {
  const key = ownerKey(owner);
  return tabs.find((tab) => ownerKey(tabOwner(tab)) === key);
}

function dropDuplicateOwnedTabs(state: SplitTabsState): SplitTabsState {
  const keptByKey = new Map<string, string>();
  const replacedBy = new Map<string, string>();
  const tabs = state.tabs.filter((tab) => {
    const key = ownerKey(tabOwner(tab));
    if (key === null) return true;
    const kept = keptByKey.get(key);
    if (kept === undefined) {
      keptByKey.set(key, tab.id);
      return true;
    }
    replacedBy.set(tab.id, kept);
    return false;
  });
  return {
    tabs,
    activeTabId: replacedBy.get(state.activeTabId) ?? state.activeTabId,
  };
}

export const splitTabsAtom = atomWithStorage<SplitTabsState>(
  SPLIT_TABS_STORAGE_KEY,
  INITIAL_SPLIT_TABS,
  createTabScopedStorage<SplitTabsState>({
    parse: (storedValue) => parseSplitTabsState(storedValue),
    serialize: (value) => JSON.stringify(value),
  }),
  { getOnInit: true },
);

export const closedSplitItemsAtom = atom<ClosedSplitItem[]>([]);

export const permanentTabPanelAtom = atom<SplitTabPanel | null>(null);

export function isPermanentTab(
  tab: SplitTab,
  panel: SplitTabPanel | null,
): boolean {
  return (
    panel !== null &&
    tab.panel?.pluginId === panel.pluginId &&
    tab.panel.panelPath === panel.panelPath
  );
}

export function withPermanentTabFirst(
  state: SplitTabsState,
  panel: SplitTabPanel | null,
): SplitTabsState {
  if (panel === null) return state;
  const index = state.tabs.findIndex((tab) => isPermanentTab(tab, panel));
  if (index === 0) return state;
  const permanent = state.tabs[index] ?? {
    id: nextTabId(state.tabs),
    layout: null,
    projectId: null,
    name: null,
    panel,
  };
  return {
    ...state,
    tabs: [permanent, ...state.tabs.filter((_, at) => at !== index)],
  };
}

export const setPermanentTabPanelAtom = atom(
  null,
  (get, set, panel: SplitTabPanel | null) => {
    set(permanentTabPanelAtom, panel);
    const state = get(splitTabsAtom);
    const next = withPermanentTabFirst(state, panel);
    if (next !== state) set(splitTabsAtom, next);
  },
);

const NEW_THREAD_LAYOUT: SplitLayout = {
  root: { type: "pane", paneId: "pane-1", content: { kind: "new-thread" } },
  focusedPaneId: "pane-1",
};

function nextTabId(tabs: readonly SplitTab[]): string {
  const used = new Set(tabs.map((tab) => tab.id));
  let id = `tab-${Date.now().toString(36)}`;
  while (used.has(id)) id = `${id}x`;
  return id;
}

function contentProjectId(content: PaneContent): string | null {
  return content.kind === "thread" || content.kind === "thread-panel-tab"
    ? content.projectId
    : null;
}

function firstThreadProjectId(layout: SplitLayout | null): string | null {
  if (layout === null) return null;
  for (const pane of listPanes(layout.root)) {
    const projectId = contentProjectId(pane.content);
    if (projectId !== null) return projectId;
  }
  return null;
}

export function tabProjectId(
  tab: SplitTab,
  layout: SplitLayout | null = tab.layout,
): string | null {
  if (isOwnedTab(tab)) return null;
  return tab.projectId ?? firstThreadProjectId(layout);
}

export function tabAcceptsContent(
  tab: SplitTab,
  layout: SplitLayout | null,
  content: PaneContent,
): boolean {
  const incoming = contentProjectId(content);
  const bound = tabProjectId(tab, layout);
  return incoming === null || bound === null || bound === incoming;
}

export function activeTabAcceptsContent(
  store: Pick<ReturnType<typeof useStore>, "get">,
  content: PaneContent,
): boolean {
  const state = store.get(splitTabsAtom);
  const active = state.tabs.find((tab) => tab.id === state.activeTabId);
  return (
    active === undefined ||
    tabAcceptsContent(active, store.get(splitLayoutAtom), content)
  );
}

function snapshotActiveTab(
  state: SplitTabsState,
  activeLayout: SplitLayout | null,
): SplitTab[] {
  return state.tabs.map((tab) =>
    tab.id === state.activeTabId
      ? {
          ...tab,
          layout: activeLayout,
          projectId: tabProjectId(tab, activeLayout),
        }
      : tab,
  );
}

export const bindActiveTabProjectAtom = atom(
  null,
  (get, set, projectId: string) => {
    const state = get(splitTabsAtom);
    const active = state.tabs.find((tab) => tab.id === state.activeTabId);
    if (active === undefined || isOwnedTab(active)) return;
    if (active.projectId !== null) return;
    set(splitTabsAtom, {
      ...state,
      tabs: state.tabs.map((tab) =>
        tab.id === active.id ? { ...tab, projectId } : tab,
      ),
    });
  },
);

export function insertSplitTab(
  state: SplitTabsState,
  activeLayout: SplitLayout | null,
  layout: SplitLayout | null,
  projectId: string | null,
  name: string | null = null,
): SplitTabsState | null {
  const tabs = snapshotActiveTab(state, activeLayout);
  const id = nextTabId(tabs);
  const activeIndex = tabs.findIndex((tab) => tab.id === state.activeTabId);
  tabs.splice(activeIndex + 1, 0, { id, layout, projectId, name });
  return { tabs, activeTabId: id };
}

export function selectSplitTab(
  state: SplitTabsState,
  activeLayout: SplitLayout | null,
  tabId: string,
): SplitTabsState | null {
  if (tabId === state.activeTabId) return null;
  if (!state.tabs.some((tab) => tab.id === tabId)) return null;
  return {
    tabs: snapshotActiveTab(state, activeLayout),
    activeTabId: tabId,
  };
}

export function removeSplitTab(
  state: SplitTabsState,
  activeLayout: SplitLayout | null,
  tabId: string,
): { state: SplitTabsState; closed: SplitTab } | null {
  const tabs = snapshotActiveTab(state, activeLayout);
  const index = tabs.findIndex((tab) => tab.id === tabId);
  const closed = tabs[index];
  if (closed === undefined) return null;
  tabs.splice(index, 1);
  if (tabs.length === 0) {
    tabs.push({
      id: nextTabId([closed]),
      layout: null,
      projectId: null,
      name: null,
    });
  }
  const activeTabId =
    tabId === state.activeTabId
      ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? tabs[0]!.id)
      : state.activeTabId;
  return { state: { tabs, activeTabId }, closed };
}

function layoutOfTab(state: SplitTabsState, tabId: string) {
  return state.tabs.find((tab) => tab.id === tabId)?.layout ?? null;
}

function routeLayoutFor(layout: SplitLayout | null): SplitLayout {
  return layout ?? NEW_THREAD_LAYOUT;
}

function pushClosed(
  items: readonly ClosedSplitItem[],
  item: ClosedSplitItem,
): ClosedSplitItem[] {
  return [...items, item].slice(-MAX_CLOSED_SPLIT_ITEMS);
}

function activateTabLayout(
  set: Setter,
  state: SplitTabsState,
  layout: SplitLayout,
): SplitLayout {
  set(splitTabsAtom, state);
  set(splitLayoutAtom, layout);
  set(maximizedPaneIdAtom, null);
  const projectId = state.tabs.find(
    (tab) => tab.id === state.activeTabId,
  )?.projectId;
  if (projectId !== undefined && projectId !== null) {
    set(rootComposeProjectIdAtom, projectId);
  }
  return layout;
}

export const activateSplitTabsAtom = atom(
  null,
  (_get, set, next: { state: SplitTabsState; layout: SplitLayout }) =>
    activateTabLayout(set, next.state, next.layout),
);

export const openSplitTabAtom = atom(
  null,
  (get, set, projectId: string | null = null): SplitLayout | null => {
    const next = insertSplitTab(
      get(splitTabsAtom),
      get(splitLayoutAtom),
      NEW_THREAD_LAYOUT,
      projectId,
    );
    if (next === null) return null;
    set(rootComposeProjectIdAtom, projectId ?? PERSONAL_PROJECT_ID);
    return activateTabLayout(set, next, NEW_THREAD_LAYOUT);
  },
);

function markActiveTab(
  state: SplitTabsState,
  owner: SplitTabOwner,
): SplitTabsState {
  return {
    ...state,
    tabs: state.tabs.map((tab) =>
      tab.id === state.activeTabId ? withOwner(tab, owner) : tab,
    ),
  };
}

function isBlankComposeLayout(layout: SplitLayout | null): boolean {
  return (
    layout === null ||
    (layout.root.type === "pane" && layout.root.content.kind === "new-thread")
  );
}

export const openOwnedTabAtom = atom(
  null,
  (
    get,
    set,
    open: { owner: SplitTabOwner; content: PaneContent },
  ): SplitLayout | null => {
    const state = get(splitTabsAtom);
    const activeLayout = get(splitLayoutAtom);
    const existing = findOwnedTab(state.tabs, open.owner);
    if (existing !== undefined) {
      const next = selectSplitTab(state, activeLayout, existing.id);
      return next === null
        ? routeLayoutFor(activeLayout)
        : activateTabLayout(set, next, routeLayoutFor(existing.layout));
    }
    const active = state.tabs.find((tab) => tab.id === state.activeTabId);
    const layout = singlePaneLayout(open.content);
    if (
      active !== undefined &&
      active.name === null &&
      !isOwnedTab(active) &&
      isBlankComposeLayout(activeLayout)
    ) {
      set(splitTabsAtom, markActiveTab(state, open.owner));
      if (open.content.kind === "new-thread") {
        return routeLayoutFor(activeLayout);
      }
      set(splitLayoutAtom, layout);
      return layout;
    }
    const next = insertSplitTab(state, activeLayout, layout, null);
    return next === null
      ? null
      : activateTabLayout(set, markActiveTab(next, open.owner), layout);
  },
);

export const landOwnedPanelRedirectAtom = atom(
  null,
  (get, set, thread: ThreadRef): boolean => {
    const state = get(splitTabsAtom);
    const active = state.tabs.find((tab) => tab.id === state.activeTabId);
    const activeLayout = get(splitLayoutAtom);
    const focused =
      activeLayout === null
        ? null
        : findPane(activeLayout.root, activeLayout.focusedPaneId);
    const panel = active?.panel;
    if (
      panel === undefined ||
      focused?.content.kind !== "plugin-panel" ||
      focused.content.pluginId !== panel.pluginId ||
      focused.content.panelPath !== panel.panelPath
    ) {
      return false;
    }
    const content: PaneContent = { kind: "thread", ...thread };
    const tabs = state.tabs.filter(
      (tab) =>
        tab.id === state.activeTabId ||
        tab.layout === null ||
        tab.layout.root.type !== "pane" ||
        !isSamePaneContent(tab.layout.root.content, content),
    );
    if (tabs.length !== state.tabs.length) {
      set(splitTabsAtom, { ...state, tabs });
    }
    return true;
  },
);

export const seedSplitComposeProjectAtom = atom(
  null,
  (_get, set, splitSource: PaneContent | undefined) => {
    if (splitSource?.kind === "new-thread") return;
    set(
      rootComposeProjectIdAtom,
      splitSource?.kind === "thread"
        ? splitSource.projectId
        : PERSONAL_PROJECT_ID,
    );
  },
);

interface ThreadRef {
  projectId: string;
  threadId: string;
}

function singlePaneLayout(content: PaneContent): SplitLayout {
  return {
    root: { type: "pane", paneId: "pane-1", content },
    focusedPaneId: "pane-1",
  };
}

function findThreadTab(
  tabs: readonly SplitTab[],
  thread: ThreadRef,
): { tabId: string; layout: SplitLayout } | null {
  for (const tab of tabs) {
    if (tab.layout === null) continue;
    const pane = findPaneByThread(
      tab.layout.root,
      thread.projectId,
      thread.threadId,
    );
    if (pane !== null) {
      return { tabId: tab.id, layout: setFocus(tab.layout, pane.paneId) };
    }
  }
  return null;
}

export const openThreadInTabAtom = atom(
  null,
  (get, set, thread: ThreadRef): SplitLayout | null => {
    const state = get(splitTabsAtom);
    const activeLayout = get(splitLayoutAtom);
    const tabs = snapshotActiveTab(state, activeLayout);
    const found = findThreadTab(tabs, thread);
    if (found !== null) {
      return activateTabLayout(
        set,
        { tabs, activeTabId: found.tabId },
        found.layout,
      );
    }
    const layout = singlePaneLayout({ kind: "thread", ...thread });
    const next = insertSplitTab(state, activeLayout, layout, thread.projectId);
    return next === null ? null : activateTabLayout(set, next, layout);
  },
);

export const openOutsideOwnedTabAtom = atom(
  null,
  (get, set, content: PaneContent): boolean => {
    const state = get(splitTabsAtom);
    const active = state.tabs.find((tab) => tab.id === state.activeTabId);
    if (active === undefined || !isOwnedTab(active)) return false;
    const activeLayout = get(splitLayoutAtom);
    const focused =
      activeLayout === null
        ? null
        : findPane(activeLayout.root, activeLayout.focusedPaneId);
    if (focused === null || isSamePaneContent(focused.content, content)) {
      return false;
    }
    const layout = singlePaneLayout(content);
    const next = insertSplitTab(
      state,
      activeLayout,
      layout,
      content.kind === "thread" ? content.projectId : null,
    );
    if (next === null) return false;
    activateTabLayout(set, next, layout);
    return true;
  },
);

export function openThreadInTab(
  store: ReturnType<typeof useStore>,
  navigate: (route: string, options: { replace: true }) => void,
  thread: ThreadRef,
): void {
  store.set(openThreadInTabAtom, thread);
  navigate(getThreadLocationPath(thread), { replace: true });
}

export const focusThreadInOtherTabAtom = atom(
  null,
  (get, set, thread: ThreadRef): boolean => {
    const state = get(splitTabsAtom);
    const activeLayout = get(splitLayoutAtom);
    if (
      activeLayout !== null &&
      findPaneByThread(activeLayout.root, thread.projectId, thread.threadId) !==
        null
    ) {
      return false;
    }
    const tabs = snapshotActiveTab(state, activeLayout);
    const found = findThreadTab(tabs, thread);
    if (found === null) return false;
    activateTabLayout(set, { tabs, activeTabId: found.tabId }, found.layout);
    return true;
  },
);

function placeInLayout(
  layout: SplitLayout | null,
  content: PaneContent,
): SplitLayout | null {
  if (layout === null) return singlePaneLayout(content);
  const focused = findPane(layout.root, layout.focusedPaneId);
  if (focused?.content.kind === "new-thread") {
    return replacePaneContent(layout, layout.focusedPaneId, content);
  }
  const next = splitPane(layout, layout.focusedPaneId, "right", content);
  return next === layout ? null : next;
}

export const movePaneToTabAtom = atom(
  null,
  (
    get,
    set,
    move: { paneId: string; tabId: string | null },
  ): SplitLayout | null => {
    const state = get(splitTabsAtom);
    const activeLayout = get(splitLayoutAtom);
    if (activeLayout === null || move.tabId === state.activeTabId) return null;
    const pane = findPane(activeLayout.root, move.paneId);
    if (pane === null || pane.content.kind === "new-thread") return null;
    const isLastPane = countPanes(activeLayout.root) === 1;
    if (isLastPane && move.tabId === null) return null;
    const target =
      move.tabId === null
        ? null
        : state.tabs.find((tab) => tab.id === move.tabId);
    if (target === undefined) return null;
    if (
      target !== null &&
      !tabAcceptsContent(target, target.layout, pane.content)
    ) {
      return null;
    }
    const layout = placeInLayout(target?.layout ?? null, pane.content);
    if (layout === null) return null;
    const projectId =
      pane.content.kind === "thread" ? pane.content.projectId : null;
    const remaining = isLastPane
      ? state.tabs.filter((tab) => tab.id !== state.activeTabId)
      : snapshotActiveTab(state, removePane(activeLayout, move.paneId));
    if (target === null) {
      const next = insertSplitTab(
        { tabs: remaining, activeTabId: state.activeTabId },
        removePane(activeLayout, move.paneId),
        layout,
        projectId,
      );
      return next === null ? null : activateTabLayout(set, next, layout);
    }
    const tabs = remaining.map((tab) =>
      tab.id === target.id ? { ...tab, layout } : tab,
    );
    return activateTabLayout(set, { tabs, activeTabId: target.id }, layout);
  },
);

export function moveSplitTab(
  state: SplitTabsState,
  tabId: string,
  toIndex: number,
): SplitTabsState | null {
  const fromIndex = state.tabs.findIndex((tab) => tab.id === tabId);
  const clamped = Math.max(0, Math.min(toIndex, state.tabs.length - 1));
  if (fromIndex === -1 || fromIndex === clamped) return null;
  const tabs = [...state.tabs];
  const [moved] = tabs.splice(fromIndex, 1);
  tabs.splice(clamped, 0, moved!);
  return { ...state, tabs };
}

export const moveSplitTabAtom = atom(
  null,
  (get, set, move: { tabId: string; toIndex: number }) => {
    const next = moveSplitTab(get(splitTabsAtom), move.tabId, move.toIndex);
    if (next === null) return;
    set(splitTabsAtom, withPermanentTabFirst(next, get(permanentTabPanelAtom)));
  },
);

export interface CrossTabPaneMove {
  sourceTabId: string;
  paneId: string;
  targetPaneId: string;
  zone: SplitSide | "center";
}

function crossTabMoveSource(
  state: SplitTabsState,
  activeLayout: SplitLayout | null,
  move: CrossTabPaneMove,
) {
  if (move.sourceTabId === state.activeTabId) return null;
  const source = state.tabs.find((tab) => tab.id === move.sourceTabId);
  const active = state.tabs.find((tab) => tab.id === state.activeTabId);
  if (source?.layout == null || active === undefined) return null;
  const pane = findPane(source.layout.root, move.paneId);
  if (pane === null || !tabAcceptsContent(active, activeLayout, pane.content)) {
    return null;
  }
  return { layout: source.layout, content: pane.content };
}

function placeMovedPane(
  layout: SplitLayout,
  move: CrossTabPaneMove,
  content: PaneContent,
): SplitLayout | null {
  if (findPaneByContent(layout.root, content) !== null) return null;
  if (move.zone === "center") {
    return findPane(layout.root, move.targetPaneId)?.content.kind ===
      "new-thread"
      ? replacePaneContent(layout, move.targetPaneId, content)
      : null;
  }
  if (countPanes(layout.root) >= MAX_PANES) return null;
  const next = splitPane(layout, move.targetPaneId, move.zone, content);
  return next === layout ? null : next;
}

export function canMovePaneAcrossTabs(
  state: SplitTabsState,
  activeLayout: SplitLayout | null,
  move: CrossTabPaneMove,
): boolean {
  const source = crossTabMoveSource(state, activeLayout, move);
  return (
    source !== null &&
    activeLayout !== null &&
    placeMovedPane(activeLayout, move, source.content) !== null
  );
}

export const movePaneAcrossTabsAtom = atom(
  null,
  (get, set, move: CrossTabPaneMove): SplitLayout | null => {
    const state = get(splitTabsAtom);
    const activeLayout = get(splitLayoutAtom);
    const source = crossTabMoveSource(state, activeLayout, move);
    if (source === null || activeLayout === null) return null;
    const layout = placeMovedPane(activeLayout, move, source.content);
    if (layout === null) return null;
    const tabs = snapshotActiveTab(state, layout).flatMap((tab) => {
      if (tab.id !== move.sourceTabId) return [tab];
      if (countPanes(source.layout.root) === 1) return [];
      return [{ ...tab, layout: removePane(source.layout, move.paneId) }];
    });
    return activateTabLayout(
      set,
      { tabs, activeTabId: state.activeTabId },
      layout,
    );
  },
);

export function renameSplitTab(
  state: SplitTabsState,
  tabId: string,
  name: string,
): SplitTabsState {
  const trimmed = name.trim();
  return {
    ...state,
    tabs: state.tabs.map((tab) =>
      tab.id === tabId
        ? { ...tab, name: trimmed === "" ? null : trimmed }
        : tab,
    ),
  };
}

export const renameSplitTabAtom = atom(
  null,
  (get, set, rename: { tabId: string; name: string }) => {
    set(
      splitTabsAtom,
      renameSplitTab(get(splitTabsAtom), rename.tabId, rename.name),
    );
  },
);

export const selectSplitTabAtom = atom(
  null,
  (get, set, tabId: string): SplitLayout | null => {
    const state = get(splitTabsAtom);
    if (tabId === state.activeTabId) {
      return routeLayoutFor(get(splitLayoutAtom));
    }
    const next = selectSplitTab(state, get(splitLayoutAtom), tabId);
    if (next === null) return null;
    return activateTabLayout(
      set,
      next,
      routeLayoutFor(layoutOfTab(next, tabId)),
    );
  },
);

export const closeSplitTabAtom = atom(
  null,
  (get, set, tabId: string): SplitLayout | null => {
    const current = get(splitTabsAtom);
    const permanentPanel = get(permanentTabPanelAtom);
    if (
      current.tabs.some(
        (tab) => tab.id === tabId && isPermanentTab(tab, permanentPanel),
      )
    ) {
      return null;
    }
    const result = removeSplitTab(current, get(splitLayoutAtom), tabId);
    if (result === null) return null;
    set(splitTabsAtom, result.state);
    set(
      closedSplitItemsAtom,
      pushClosed(get(closedSplitItemsAtom), {
        kind: "tab",
        layout: result.closed.layout,
        projectId: result.closed.projectId,
        name: result.closed.name,
        owner: tabOwner(result.closed),
      }),
    );
    if (tabId !== current.activeTabId) return null;
    return activateTabLayout(
      set,
      result.state,
      routeLayoutFor(layoutOfTab(result.state, result.state.activeTabId)),
    );
  },
);

export const recordClosedPaneAtom = atom(
  null,
  (get, set, content: PaneContent) => {
    if (content.kind === "new-thread") return;
    set(
      closedSplitItemsAtom,
      pushClosed(get(closedSplitItemsAtom), { kind: "pane", content }),
    );
  },
);

export function composerDraftScope(
  layout: SplitLayout | null,
  { tabs, activeTabId }: SplitTabsState,
  paneId: string,
): PromptDraftScope {
  const firstComposerPaneId =
    layout === null
      ? null
      : (findPaneByContent(layout.root, { kind: "new-thread" })?.paneId ??
        null);
  const usesSharedDraft =
    tabs[0]?.id === activeTabId &&
    (firstComposerPaneId === null || firstComposerPaneId === paneId);
  return usesSharedDraft
    ? { kind: "new-thread" }
    : { kind: "split-new-thread", paneId: `${activeTabId}-${paneId}` };
}

function showsThread(content: PaneContent, threadIds: ReadonlySet<string>) {
  return (
    (content.kind === "thread" || content.kind === "thread-panel-tab") &&
    threadIds.has(content.threadId)
  );
}

function withoutThreadPanes(
  layout: SplitLayout | null,
  threadIds: ReadonlySet<string>,
): SplitLayout | null {
  if (layout === null) return null;
  let next = layout;
  for (const pane of listPanes(layout.root)) {
    if (!showsThread(pane.content, threadIds)) continue;
    if (countPanes(next.root) === 1) return null;
    next = removePane(next, pane.paneId);
  }
  return next;
}

export function removeThreadsFromInactiveTabs(
  state: SplitTabsState,
  threadIds: readonly string[],
): SplitTabsState | null {
  const targets = new Set(threadIds);
  let changed = false;
  const tabs = state.tabs.flatMap((tab) => {
    if (tab.id === state.activeTabId) return [tab];
    const layout = withoutThreadPanes(tab.layout, targets);
    if (layout === tab.layout) return [tab];
    changed = true;
    if (layout === null && !isOwnedTab(tab)) return [];
    return [{ ...tab, layout }];
  });
  return changed ? { ...state, tabs } : null;
}

export const closeThreadsInInactiveTabsAtom = atom(
  null,
  (get, set, threadIds: readonly string[]) => {
    const next = removeThreadsFromInactiveTabs(get(splitTabsAtom), threadIds);
    if (next !== null) set(splitTabsAtom, next);
  },
);

function focusedThreadRoute(layout: SplitLayout): ThreadRef | null {
  const focused = findPane(layout.root, layout.focusedPaneId);
  return focused?.content.kind === "thread"
    ? {
        projectId: focused.content.projectId,
        threadId: focused.content.threadId,
      }
    : null;
}

export const closeThreadsInAllTabsAtom = atom(
  null,
  (get, set, threadIds: readonly string[]): ClosePanesForThreadsResult => {
    set(closeThreadsInInactiveTabsAtom, threadIds);
    const state = get(splitTabsAtom);
    const active = state.tabs.find((tab) => tab.id === state.activeTabId);
    const activeLayout = get(splitLayoutAtom);
    const activeTabOnlyShowsThreads =
      activeLayout !== null &&
      withoutThreadPanes(activeLayout, new Set(threadIds)) === null;
    if (
      !activeTabOnlyShowsThreads ||
      state.tabs.length < 2 ||
      (active !== undefined && isOwnedTab(active))
    ) {
      return set(closePanesForThreadsAtom, threadIds);
    }
    const removed = removeSplitTab(state, null, state.activeTabId);
    if (removed === null) return set(closePanesForThreadsAtom, threadIds);
    const layout = routeLayoutFor(
      layoutOfTab(removed.state, removed.state.activeTabId),
    );
    activateTabLayout(set, removed.state, layout);
    return { removedAny: true, focusedRoute: focusedThreadRoute(layout) };
  },
);

export const reopenClosedSplitItemAtom = atom(
  null,
  (get, set): SplitLayout | null => {
    const items = get(closedSplitItemsAtom);
    const item = items.at(-1);
    if (item === undefined) return null;
    const activeLayout = get(splitLayoutAtom);
    if (item.kind === "tab") {
      const state = get(splitTabsAtom);
      const layout = routeLayoutFor(item.layout);
      const existing =
        item.owner === null ? undefined : findOwnedTab(state.tabs, item.owner);
      if (existing !== undefined) {
        set(closedSplitItemsAtom, items.slice(0, -1));
        const selected = selectSplitTab(state, activeLayout, existing.id);
        return selected === null
          ? routeLayoutFor(activeLayout)
          : activateTabLayout(set, selected, routeLayoutFor(existing.layout));
      }
      const next = insertSplitTab(
        state,
        activeLayout,
        layout,
        item.projectId,
        item.name,
      );
      if (next === null) return null;
      set(closedSplitItemsAtom, items.slice(0, -1));
      return activateTabLayout(
        set,
        item.owner === null ? next : markActiveTab(next, item.owner),
        layout,
      );
    }
    const base = routeLayoutFor(activeLayout);
    const alreadyOpen = findPaneByContent(base.root, item.content);
    if (alreadyOpen !== null) {
      set(closedSplitItemsAtom, items.slice(0, -1));
      const focusedLayout = setFocus(base, alreadyOpen.paneId);
      set(splitLayoutAtom, focusedLayout);
      return focusedLayout;
    }
    const focused = findPane(base.root, base.focusedPaneId);
    const focusedDraft = getPromptDraftAccessor(
      composerDraftScope(base, get(splitTabsAtom), base.focusedPaneId),
    ).getCurrent();
    const layout =
      focused?.content.kind === "new-thread" && isPromptDraftEmpty(focusedDraft)
        ? replacePaneContent(base, base.focusedPaneId, item.content)
        : splitPane(base, base.focusedPaneId, "right", item.content);
    if (layout === base) return null;
    set(closedSplitItemsAtom, items.slice(0, -1));
    set(splitLayoutAtom, layout);
    return layout;
  },
);
