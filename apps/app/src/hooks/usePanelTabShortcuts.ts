import { SPLIT_TAB_SELECT_APP_COMMAND_IDS } from "@bb/domain";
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

export function usePanelTabShortcuts(): void {
  const runner = useAppCommandRunner();
  useAppCommandHandler(
    "pane.close",
    ({ target }) =>
      openFocusedPanel() !== null && runner.dispatch("panel.close", target),
    PANEL_TAB_SHORTCUT_PRIORITY,
  );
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
