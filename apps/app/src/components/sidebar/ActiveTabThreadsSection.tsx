import { useAtomValue } from "jotai";
import { useLocation, useNavigate } from "react-router-dom";
import { cn } from "@bb/shared-ui/lib/utils";
import { CHROME_SECTION_LABEL_CLASS } from "@bb/shared-ui/chrome-style-tokens";
import {
  ThreadStatusDot,
  useThreadDescendants,
  useThreadEntriesById,
} from "@/components/thread/ThreadStatusDot";
import { useUsesSwipeChrome } from "@/components/layout/useUsesSwipeChrome";
import { listPanes } from "@/lib/split-layout";
import { splitLayoutAtom } from "@/lib/split-layout/atoms";
import { isOwnedTab, splitTabsAtom } from "@/lib/split-layout/tabs";
import {
  getThreadLocationPath,
  PINNED_TAB_ROUTE_PATH,
} from "@/lib/route-paths";
import { getThreadDisplayTitle } from "@/lib/thread-title";
import { useDefaultRequestRename } from "@/lib/thread-actions/thread-action-registry";
import { threadDot } from "@/components/thread/thread-dot";

export function ActiveTabThreadsSection({
  onNavigate,
}: {
  onNavigate: () => void;
}) {
  const layout = useAtomValue(splitLayoutAtom);
  const { tabs, activeTabId } = useAtomValue(splitTabsAtom);
  const entries = useThreadEntriesById();
  const descendants = useThreadDescendants();
  const navigate = useNavigate();
  const requestRename = useDefaultRequestRename();
  const isPinnedTab = useLocation().pathname === PINNED_TAB_ROUTE_PATH;
  const hidesTabs = useUsesSwipeChrome();
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  if (
    hidesTabs ||
    isPinnedTab ||
    layout === null ||
    (activeTab !== undefined && isOwnedTab(activeTab))
  ) {
    return null;
  }
  const focusedPaneId = layout.focusedPaneId;
  const rows = listPanes(layout.root).flatMap((pane) => {
    if (pane.content.kind !== "thread") return [];
    const entry = entries.get(pane.content.threadId);
    if (entry === undefined) return [];
    return [{ pane, content: pane.content, entry }];
  });
  if (rows.length === 0) return null;
  const tabName = activeTab?.name ?? null;
  return (
    <section aria-label="Threads in this tab" className="px-2">
      <div
        className={cn(
          CHROME_SECTION_LABEL_CLASS,
          "flex h-7 items-center truncate px-2",
        )}
      >
        {tabName ?? "This tab"}
      </div>
      <ul className="flex flex-col">
        {rows.map(({ pane, content, entry }) => (
          <li key={pane.paneId}>
            <button
              type="button"
              aria-current={pane.paneId === focusedPaneId ? "true" : undefined}
              className={cn(
                "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                pane.paneId === focusedPaneId && "bg-sidebar-accent",
              )}
              onClick={() => {
                navigate(getThreadLocationPath(content));
                onNavigate();
              }}
              onDoubleClick={() => requestRename(content.threadId)}
            >
              <span className="flex size-3 shrink-0 items-center justify-center">
                <ThreadStatusDot dot={threadDot(entry, descendants)} />
              </span>
              <span className="min-w-0 flex-1 truncate">
                {getThreadDisplayTitle(entry)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
