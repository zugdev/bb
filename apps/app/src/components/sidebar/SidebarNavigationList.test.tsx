// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import type { ExperimentalBadge } from "@get-bb/plugin-sdk";
import { createStore, Provider } from "jotai";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompactViewportOverrideProvider } from "@bb/shared-ui/hooks/use-compact-viewport";
import { TooltipProvider } from "@bb/shared-ui/tooltip";
import { SidebarProvider } from "@/components/ui/sidebar";
import {
  pluginNavPanelOrderAtom,
  pluginNavVisiblePanelKeysAtom,
} from "@/components/plugin/pluginNavSidebarAtoms";
import {
  markPluginFrontendsSettled,
  resetPluginFrontendBootStateForTest,
} from "@/lib/plugin-frontend-boot-state";
import {
  resetPluginSlotStoreForTest,
  setPluginSlotRegistrations,
} from "@/lib/plugin-slots";
import { getThreadLocationPath } from "@/lib/route-paths";
import { splitLayoutAtom } from "@/lib/split-layout/atoms";
import {
  bundledNavigationSlot,
  registerNavigationPlugin,
} from "@/test/fixtures/navigation-plugin";
import { makePluginRegistrationSet as registrationSet } from "@/test/fixtures/plugins";
import {
  SidebarNavigationProviderMount,
  SidebarNavigationRegion,
  useSidebarNavigationCustomize,
} from "./SidebarNavigationHost";
import { SidebarNavigationHeader } from "./SidebarNavigationHeader";
import { SidebarNavigationModelProvider } from "./SidebarNavigationModel";
import { SidebarVisibilityCustomize } from "./SidebarVisibilityControls";

const mocks = vi.hoisted(() => ({
  shortcuts: new Map([
    ["plugin:manager/talk", { label: "⌘`", ariaKeyshortcuts: "Meta+`" }],
  ]),
  dispatch: vi.fn(),
  onNavigate: vi.fn(),
  onNewChat: vi.fn(),
}));

vi.mock("@/components/commands/AppCommandProvider", () => ({
  useAppCommandRunner: () => ({
    dispatch: mocks.dispatch,
  }),
  useAppCommandShortcuts: () => mocks.shortcuts,
  useIsAppCommandAvailable: () => true,
  useIsAppCommandModifierHeld: () => false,
}));

const THREAD_PATH = getThreadLocationPath({
  projectId: "proj_one",
  threadId: "thr_one",
});
const ALL_KEYS = [
  "__bb__/new-thread",
  "__bb__/search-threads",
  "__bb__/extensions",
  "__bb__/skills",
  "garden/docs",
];

function ListHarness({ splitEnabled }: { splitEnabled: boolean }) {
  const location = useLocation();
  const customize = useSidebarNavigationCustomize();
  const resolved = {
    kind: "plugin" as const,
    slot: bundledNavigationSlot("top-list"),
    fallback: null,
  };
  return (
    <SidebarNavigationModelProvider
      onNavigate={mocks.onNavigate}
      onNewChat={mocks.onNewChat}
      onOpenCustomize={customize.open}
      splitEnabled={splitEnabled}
    >
      <SidebarNavigationHeader resolved={resolved} />
      <SidebarNavigationRegion placement="list" customize={customize}>
        <SidebarNavigationProviderMount resolved={resolved} />
      </SidebarNavigationRegion>
      <output data-testid="pathname">{location.pathname}</output>
    </SidebarNavigationModelProvider>
  );
}

function renderList(
  initialPath: string,
  options: {
    visibleKeys?: string[];
    isCompactViewport?: boolean;
    store?: ReturnType<typeof createStore>;
    splitEnabled?: boolean;
  } = {},
) {
  const store = options.store ?? createStore();
  if (options.visibleKeys) {
    store.set(pluginNavPanelOrderAtom, ALL_KEYS);
    store.set(pluginNavVisiblePanelKeysAtom, options.visibleKeys);
  }
  return render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[initialPath]}>
        <CompactViewportOverrideProvider
          isCompactViewport={options.isCompactViewport ?? false}
        >
          <TooltipProvider>
            <SidebarProvider>
              <ListHarness splitEnabled={options.splitEnabled ?? false} />
            </SidebarProvider>
          </TooltipProvider>
        </CompactViewportOverrideProvider>
      </MemoryRouter>
    </Provider>,
  );
}

function list(): HTMLElement {
  return screen.getByTestId("sidebar-navigation-list");
}

function header(): HTMLElement {
  return screen.getByTestId("sidebar-header-slot");
}

function rowButtons(container: HTMLElement): HTMLElement[] {
  return within(container)
    .getAllByRole("button")
    .filter(
      (button) => !button.getAttribute("aria-label")?.endsWith(" options"),
    );
}

function rowLabels(): string[] {
  return rowButtons(list()).map((button) => button.textContent ?? "");
}

function registerDocs(useBadge?: () => ExperimentalBadge | null) {
  setPluginSlotRegistrations(
    "garden",
    registrationSet({
      navPanels: [
        {
          id: "docs",
          title: "Docs",
          icon: "BookOpen",
          path: "docs",
          component: () => null,
          ...(useBadge ? { experimental_useBadge: useBadge } : {}),
        },
      ],
    }),
  );
}

function registerDocsBadge(badge: ExperimentalBadge) {
  const subscribe = () => () => {};
  registerDocs(() => useSyncExternalStore(subscribe, () => badge));
}

await SidebarVisibilityCustomize.preload();

beforeEach(async () => {
  vi.clearAllMocks();
  setPluginSlotRegistrations(
    "bb--skills",
    registrationSet({
      navPanels: [
        {
          id: "library",
          title: "Skills",
          icon: "Zap",
          path: "library",
          component: () => null,
        },
      ],
    }),
  );
  resetPluginFrontendBootStateForTest();
  markPluginFrontendsSettled();
  window.localStorage.clear();
  registerDocs();
  await registerNavigationPlugin();
});

afterEach(() => {
  cleanup();
  resetPluginFrontendBootStateForTest();
  resetPluginSlotStoreForTest();
  window.localStorage.clear();
});

describe("SidebarNavigationList", () => {
  it("labels each visible destination in a row and puts hidden ones, New thread included, behind the header's More", async () => {
    renderList(THREAD_PATH, {
      visibleKeys: ["__bb__/extensions", "garden/docs"],
    });

    expect(rowLabels()).toEqual(["Plugins", "Docs"]);

    fireEvent.keyDown(within(header()).getByRole("button", { name: "More" }), {
      key: "Enter",
    });
    const menu = await screen.findByTestId("sidebar-navigation-more-menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "New thread",
      "Search threads",
      "Skills",
      "Customize navigation",
    ]);
  });

  it("runs a plugin command from its own row without changing the page", () => {
    setPluginSlotRegistrations(
      "manager",
      registrationSet({
        commandPaletteActions: [
          {
            target: "app",
            id: "talk",
            title: "Talk to Manager",
            defaultShortcut: null,
            experimental_navigation: { title: "Manager", icon: "Mic" },
            run: () => {},
          },
          {
            target: "app",
            id: "other",
            title: "No row",
            defaultShortcut: null,
            run: () => {},
          },
        ],
      }),
    );
    renderList(THREAD_PATH, { visibleKeys: ["__bb__/extensions"] });

    expect(rowLabels()).toEqual(["Plugins", "Manager"]);
    const row = within(list()).getByRole("button", { name: "Manager (⌘`)" });
    expect(row.getAttribute("aria-keyshortcuts")).toBe("Meta+`");
    fireEvent.click(row);

    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith(
      "plugin:manager/talk",
      null,
    );
    expect(mocks.onNavigate).toHaveBeenCalledOnce();
    expect(screen.getByTestId("pathname").textContent).toBe(THREAD_PATH);
  });

  it("scrolls the destinations, New thread among them", () => {
    renderList(THREAD_PATH);

    const destinations = screen.getByTestId("sidebar-navigation-destinations");
    expect(destinations.className).toContain("overflow-y-auto");
    expect(
      rowButtons(destinations).map((button) => button.textContent),
    ).toEqual(["New thread", "Plugins", "Skills", "Docs"]);
  });

  it("hides New thread from Customize like any other row", async () => {
    const store = createStore();
    renderList(THREAD_PATH, { store });

    fireEvent.keyDown(within(header()).getByRole("button", { name: "More" }), {
      key: "Enter",
    });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Customize navigation" }),
    );
    const editor = await screen.findByTestId("sidebar-navigation-customize");
    fireEvent.click(
      within(editor).getByRole("checkbox", { name: /New thread/u }),
    );

    expect(rowLabels()).toEqual(["Plugins", "Skills", "Docs"]);
    expect(store.get(pluginNavVisiblePanelKeysAtom)).not.toContain(
      "__bb__/new-thread",
    );
  });

  it("marks More when a badged destination is hidden under it", () => {
    registerDocsBadge({ label: "Needs review" });
    renderList(THREAD_PATH, { visibleKeys: ["__bb__/extensions"] });

    const more = within(header()).getByRole("button", {
      name: "More, Docs: Needs review",
    });
    expect(more.querySelector('[data-nav-rail-badge="dot"]')).not.toBeNull();
  });

  it("customizes the list from More and returns focus to More", async () => {
    renderList(THREAD_PATH);
    const more = within(header()).getByRole("button", { name: "More" });

    fireEvent.keyDown(more, { key: "Enter" });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Customize navigation" }),
    );

    const editor = await screen.findByTestId("sidebar-navigation-customize");
    const checklist = within(editor).getByRole("list", {
      name: "Sidebar navigation",
    });
    fireEvent.click(
      within(checklist).getByRole("checkbox", { name: /Skills/u }),
    );
    expect(rowLabels()).not.toContain("Skills");

    fireEvent.click(within(editor).getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(screen.queryByTestId("sidebar-navigation-customize")).toBeNull(),
    );
    expect(document.activeElement).toBe(more);
  });

  it("hides More when nothing is hidden", () => {
    renderList(THREAD_PATH, {
      visibleKeys: ALL_KEYS,
    });

    expect(within(header()).queryByRole("button")).toBeNull();
  });

  it("opens a row's options from its menu button and customizes from there", async () => {
    renderList(THREAD_PATH);

    fireEvent.keyDown(
      within(list()).getByRole("button", { name: "Docs panel options" }),
      { key: "Enter" },
    );
    const menu = await screen.findByRole("menu", {
      name: "Docs panel options",
    });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "View details",
      "Hide from sidebar",
      "Customize navigation",
      "Disable",
    ]);
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Customize navigation" }),
    );

    expect(
      await screen.findByTestId("sidebar-navigation-customize"),
    ).toBeDefined();
  });

  it("shows where a plugin panel sits when it is open in a split", () => {
    const store = createStore();
    store.set(splitLayoutAtom, {
      focusedPaneId: "pane-thread",
      root: {
        type: "split",
        dir: "row",
        sizes: [0.5, 0.5],
        children: [
          {
            type: "pane",
            paneId: "pane-docs",
            content: {
              kind: "plugin-panel",
              pluginId: "garden",
              panelPath: "docs",
              subPath: "",
            },
          },
          {
            type: "pane",
            paneId: "pane-thread",
            content: {
              kind: "thread",
              projectId: "proj_one",
              threadId: "thr_one",
            },
          },
        ],
      },
    });
    renderList(THREAD_PATH, { store, splitEnabled: true });

    expect(
      screen.getByRole("img", { name: "Docs, open in split" }),
    ).toBeDefined();
  });
});
