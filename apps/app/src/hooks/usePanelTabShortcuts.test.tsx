// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AppCommandProvider,
  useAppCommandHandler,
  useAppCommandRunner,
  type AppCommandRunner,
} from "@/components/commands/AppCommandProvider";
import { useAppPanelController } from "@/lib/app-fixed-tab-navigation";
import {
  AppNavigationSurfaceProvider,
  resetFocusedAppNavigationSurfacesForTest,
} from "@/lib/app-navigation-host";
import type { AppPanelTabEntry } from "@/lib/app-panel-tabs";
import { usePanelTabShortcuts } from "./usePanelTabShortcuts";

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemConfig: () => ({
    data: { generalSettings: { showKeyboardHints: false }, keybindings: [] },
  }),
}));

function entry(key: string, select: () => void): AppPanelTabEntry {
  return {
    key,
    title: key,
    status: null,
    closable: true,
    detail: { kind: "new-tab" },
    icon: null,
    select,
    close: () => undefined,
  };
}

const runnerRef: { current: AppCommandRunner | null } = { current: null };

function Harness({
  isOpen,
  selectFirst,
  selectSecond,
  closePanelTab,
  closePane,
  selectSplitTab,
  newPanelTab,
  newSplitTab,
}: {
  isOpen: boolean;
  selectFirst: () => void;
  selectSecond: () => void;
  closePanelTab: () => boolean;
  closePane: () => boolean;
  selectSplitTab: () => boolean;
  newPanelTab: () => boolean;
  newSplitTab: () => boolean;
}) {
  const runner = useAppCommandRunner();
  useEffect(() => {
    runnerRef.current = runner;
  }, [runner]);
  usePanelTabShortcuts();
  const panel = useAppPanelController({
    activeTabId: null,
    close: () => undefined,
    destinations: [],
  });
  panel.publishTabs({
    open: isOpen,
    selectedKey: "first",
    entries: [entry("first", selectFirst), entry("second", selectSecond)],
  });
  useAppCommandHandler("panel.close", closePanelTab);
  useAppCommandHandler("pane.close", closePane);
  useAppCommandHandler("splitTab.select.2", selectSplitTab);
  useAppCommandHandler("panel.newTab", newPanelTab);
  useAppCommandHandler("splitTab.new", newSplitTab);
  return (
    <AppNavigationSurfaceProvider capabilities={{ panel }} isFocused>
      {null}
    </AppNavigationSurfaceProvider>
  );
}

afterEach(() => {
  cleanup();
  resetFocusedAppNavigationSurfacesForTest();
});

describe("usePanelTabShortcuts", () => {
  it("routes tab shortcuts to the open panel and falls back to split tabs when it is closed", async () => {
    const props = {
      selectFirst: vi.fn(),
      selectSecond: vi.fn(),
      closePanelTab: vi.fn(() => true),
      closePane: vi.fn(() => true),
      selectSplitTab: vi.fn(() => true),
      newPanelTab: vi.fn(() => true),
      newSplitTab: vi.fn(() => true),
    };
    const view = render(
      <AppCommandProvider>
        <Harness isOpen {...props} />
      </AppCommandProvider>,
    );
    await act(async () => undefined);
    const dispatch = (
      command: "pane.close" | "splitTab.select.2" | "splitTab.new",
    ) => runnerRef.current?.dispatch(command, null);

    expect(dispatch("splitTab.select.2")).toBe(true);
    expect(dispatch("pane.close")).toBe(true);
    expect(dispatch("splitTab.new")).toBe(true);
    expect(props.newPanelTab).toHaveBeenCalledTimes(1);
    expect(props.newSplitTab).not.toHaveBeenCalled();
    expect(props.selectSecond).toHaveBeenCalledTimes(1);
    expect(props.closePanelTab).toHaveBeenCalledTimes(1);
    expect(props.selectSplitTab).not.toHaveBeenCalled();
    expect(props.closePane).not.toHaveBeenCalled();

    view.rerender(
      <AppCommandProvider>
        <Harness isOpen={false} {...props} />
      </AppCommandProvider>,
    );
    await act(async () => undefined);
    dispatch("splitTab.select.2");
    dispatch("pane.close");
    dispatch("splitTab.new");
    expect(props.newPanelTab).toHaveBeenCalledTimes(1);
    expect(props.newSplitTab).toHaveBeenCalledTimes(1);
    expect(props.selectSecond).toHaveBeenCalledTimes(1);
    expect(props.closePanelTab).toHaveBeenCalledTimes(1);
    expect(props.selectSplitTab).toHaveBeenCalledTimes(1);
    expect(props.closePane).toHaveBeenCalledTimes(1);
  });
});
