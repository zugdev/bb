import {
  SPLIT_TAB_SELECT_APP_COMMAND_IDS,
  type KeyboardCommandId,
} from "@bb/domain";
import {
  useAppCommandHandler,
  useAppCommandRunner,
  useIndexedAppCommandHandlers,
} from "@/components/commands/AppCommandProvider";
import { getFocusedAppPanelController } from "@/lib/app-fixed-tab-navigation";

const PANEL_TAB_SHORTCUT_PRIORITY = 1;

function openFocusedPanel() {
  const panel = getFocusedAppPanelController();
  return panel?.getTabs().open === true ? panel : null;
}

function useForwardToOpenPanel(
  command: KeyboardCommandId,
  panelCommand: KeyboardCommandId,
) {
  const runner = useAppCommandRunner();
  useAppCommandHandler(
    command,
    ({ target }) =>
      openFocusedPanel() !== null && runner.dispatch(panelCommand, target),
    PANEL_TAB_SHORTCUT_PRIORITY,
  );
}

export function usePanelTabShortcuts(): void {
  useForwardToOpenPanel("pane.close", "panel.close");
  useForwardToOpenPanel("splitTab.new", "panel.newTab");
  useForwardToOpenPanel("splitTab.reopenClosed", "panel.reopenClosedTab");
  useIndexedAppCommandHandlers(
    SPLIT_TAB_SELECT_APP_COMMAND_IDS,
    (index) => {
      const panel = openFocusedPanel();
      if (panel === null) return false;
      const tab = panel.getTabs().tabs[index];
      if (tab !== undefined) panel.selectTab(tab.key);
      return true;
    },
    PANEL_TAB_SHORTCUT_PRIORITY,
  );
}
