import { preloadThreadSecondaryPanel } from "@/components/secondary-panel/lazySecondaryPanelComponents";
import {
  ThreadStatusDot,
  useThreadDot,
} from "@/components/thread/ThreadStatusDot";
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Button } from "@bb/shared-ui/button";
import { useAtomValue } from "jotai";
import type { PluginBoundThreadAction } from "@get-bb/plugin-sdk";
import { COARSE_POINTER_TOOLBAR_ACTION_BUTTON_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { Icon } from "@bb/shared-ui/icon";
import { observeSharedResize } from "@bb/shared-ui/lib/shared-resize-observer";
import {
  SPLIT_BUTTON_DESTRUCTIVE_CLASS,
  SplitButton,
} from "@/components/ui/split-button.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import { ThreadActionLabel } from "@/components/thread/ThreadActionMenuItems";
import {
  AppPageHeader,
  HEADER_ICON_BUTTON_CLASS,
  HEADER_PANE_ACTION_ICON_BUTTON_CLASS,
} from "@/components/layout/AppPageHeader";
import {
  getBbDesktopInfo,
  MACOS_WINDOW_NO_DRAG_CLASS,
  shouldUseMacosDesktopChrome,
} from "@/lib/bb-desktop";
import { useUsesSwipeChrome } from "@/components/layout/useUsesSwipeChrome";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  useAppCommandHandler,
  useAppCommandShortcut,
} from "@/components/commands/AppCommandProvider";
import { useSidebarRename } from "@/components/sidebar/SidebarInlineRename";
import { useThreadActions } from "@/components/thread/ThreadActionsProvider";
import { ThreadTitle } from "@/components/thread/ThreadTitleMentions";
import {
  PluginThreadHeaderTitle,
  usePluginThreadHeaderTitle,
} from "@/components/plugin/PluginThreadHeaderTitle";
import {
  useThreadHeaderActionEntries,
  type ThreadHeaderActionEntry,
} from "@/lib/thread-actions/thread-action-registry";
import { SecondaryPanelHostLayoutContext } from "@/components/secondary-panel/SecondaryPanelHostLayoutContext";
import {
  RIGHT_PANEL_TOGGLE_BUTTON_CLASS,
  RIGHT_PANEL_TOGGLE_ICON_NAME,
  RIGHT_PANEL_TOGGLE_SHORTCUT_HINT_CLASS,
} from "@/components/secondary-panel/panelToggleControlState";
import { AppCommandShortcutHint } from "@/components/commands/AppCommandShortcutHint";
import { CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS } from "@bb/shared-ui/chrome-style-tokens";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import { useElementWidth } from "@/hooks/useElementWidth";
import {
  PluginThreadHeaderTrailing,
  useHasPluginThreadHeaderTrailing,
} from "@/components/plugin/PluginThreadHeaderTrailing";
import { dimInactiveSplitsAtom } from "@/lib/split-layout/atoms";
import {
  CONTEXT_INACTIVE_TEXT_CLASS,
  CONTEXT_SELECTION_SURFACE_CLASS,
} from "@bb/shared-ui/context-selection";
import { usePaneContext } from "./PaneContext";
import { PaneMaximizeButton } from "./PaneMaximizeButton";
import { PaneDragHandle } from "./PaneDragHandle";
import { PluginThreadHeaderLeading } from "@/components/plugin/PluginThreadHeaderLeading";

const THREAD_HEADER_ACTION_BUTTON_CLASS = cn(
  COARSE_POINTER_TOOLBAR_ACTION_BUTTON_CLASS,
  "border-border/70 bg-transparent font-normal hover:bg-state-hover",
);
const NARROW_SPLIT_HEADER_MAX_WIDTH = 560;
const TRAILING_CONTROLS_IN_HEADER_MIN_WIDTH = 768;
const INTERACTIVE_TITLE_TARGET_SELECTOR =
  "a, button, input, select, textarea, label, [role='button'], [role='link'], [contenteditable='true']";

function HeaderActionButtonContent({
  action,
}: {
  action: PluginBoundThreadAction;
}) {
  return (
    <>
      <Icon name={action.icon} aria-hidden="true" />
      {action.label}
    </>
  );
}

function HeaderActionTooltip({
  detail,
  children,
}: {
  detail: string | undefined;
  children: ReactNode;
}) {
  if (detail === undefined) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{children}</span>
      </TooltipTrigger>
      <TooltipContent>{detail}</TooltipContent>
    </Tooltip>
  );
}

function isInteractiveTitleTarget(event: ReactPointerEvent): boolean {
  if (!(event.target instanceof Element)) return false;
  const interactive = event.target.closest(INTERACTIVE_TITLE_TARGET_SELECTOR);
  return interactive !== null && event.currentTarget.contains(interactive);
}

export interface ThreadDetailHeaderActionsMenuArgs {
  includeResponsiveActions: boolean;
  headerActions: readonly ThreadHeaderActionEntry[];
  requestRename: (threadId: string) => void;
  onCloseAutoFocus: (event: Event) => void;
}

interface ThreadDetailHeaderProps {
  actionsMenu: ((args: ThreadDetailHeaderActionsMenuArgs) => ReactNode) | null;
  contextCardButton?: ReactNode;
  environmentId: string | null;
  isSecondaryPanelOpen: boolean;
  onClosePane?: () => void;
  onToggleSecondaryPanel: () => void;
  pluginActions?: ReactNode;
  thread: { id: string; projectId: string };
  threadTitle: string;
}

export function ThreadDetailHeader({
  actionsMenu,
  environmentId,
  isSecondaryPanelOpen,
  onClosePane,
  onToggleSecondaryPanel,
  pluginActions,
  thread,
  threadTitle,
  contextCardButton,
}: ThreadDetailHeaderProps) {
  const isCompactViewport = useIsCompactViewport();
  const hidesChromeToggles = useUsesSwipeChrome();
  const threadId = thread.id;
  const threadDot = useThreadDot(threadId);
  const hasPluginTrailing = useHasPluginThreadHeaderTrailing();
  const { ref: measuredHeaderRef, width: measuredHeaderWidth } =
    useElementWidth();
  const trailingFitsHeader =
    measuredHeaderWidth >= TRAILING_CONTROLS_IN_HEADER_MIN_WIDTH;
  const trailingPlacement = trailingFitsHeader ? "inline" : "below";
  const headerActions = useThreadHeaderActionEntries(thread);
  const pluginTitle = usePluginThreadHeaderTitle();
  const pluginTitleSlot =
    pluginTitle.kind === "plugin" ? pluginTitle.registration : null;
  const [primaryAction, ...secondaryActions] = headerActions;
  const { renameThreadAsync } = useThreadActions();
  const handleRename = useCallback(
    (nextTitle: string) => renameThreadAsync(threadId, nextTitle),
    [renameThreadAsync, threadId],
  );
  const {
    editor,
    isEditing,
    startEditing,
    startEditingFromDoubleClick,
    startEditingFromMenu,
    onCloseAutoFocus,
  } = useSidebarRename({
    kind: "thread",
    id: threadId,
    name: threadTitle,
    label: "Thread name",
    onSave: handleRename,
  });
  const [desktopInfo] = useState(getBbDesktopInfo);
  const dimsInactiveSplits = useAtomValue(dimInactiveSplitsAtom);
  const panelShortcut = useAppCommandShortcut("panel.toggle");
  const usesDesktopChrome = shouldUseMacosDesktopChrome(desktopInfo);
  const headerRef = useRef<HTMLElement>(null!);
  const {
    beginPaneDrag,
    isFocused,
    isSplitPane,
    reservesWindowPanelToggle,
    secondaryPanelHost,
  } = usePaneContext();
  useAppCommandHandler("thread.rename", () => {
    if (!isFocused) return false;
    startEditing();
    return true;
  });
  const hostLayout = useContext(SecondaryPanelHostLayoutContext);
  const isWindowPanelOpen = hostLayout?.isOpen === true;
  const pressedWhileUnfocusedRef = useRef(false);
  const isSplitPaneHeader = isSplitPane && beginPaneDrag !== undefined;
  const [isNarrowSplitPane, setIsNarrowSplitPane] = useState(false);
  const usesResponsiveActionOverflow =
    isCompactViewport || (isSplitPaneHeader && isNarrowSplitPane);
  useLayoutEffect(() => {
    if (!isSplitPaneHeader) {
      return;
    }

    const header = headerRef.current;
    const pane = header.closest<HTMLElement>("[data-split-pane-id]");
    const measuredElement = pane ?? header;
    const read = () => measuredElement.getBoundingClientRect().width;
    const write = (width: number) => {
      if (width > 0) {
        setIsNarrowSplitPane(width < NARROW_SPLIT_HEADER_MAX_WIDTH);
      }
    };
    write(read());
    return observeSharedResize(measuredElement, { read, write });
  }, [isSplitPaneHeader]);
  const handleTitlePointerDown = (event: ReactPointerEvent) => {
    if (
      isEditing ||
      !beginPaneDrag ||
      event.button !== 0 ||
      isInteractiveTitleTarget(event)
    ) {
      return;
    }
    beginPaneDrag(event, threadTitle);
  };
  const handleTitleDoubleClick = () => {
    if (!isEditing && pluginTitleSlot === null) startEditingFromDoubleClick();
  };
  const coreTitle = <ThreadTitle title={threadTitle} />;
  const TitleElement = pluginTitleSlot === null || isEditing ? "p" : "div";
  const rightPanelIconName = RIGHT_PANEL_TOGGLE_ICON_NAME;
  const isHostedSplitPane = secondaryPanelHost !== null;
  const showRightPanelToggle =
    !hidesChromeToggles &&
    (isHostedSplitPane ? hostLayout?.isSuppressed !== true : true);
  const isRightPanelOpen = isHostedSplitPane
    ? isFocused && isWindowPanelOpen
    : isSecondaryPanelOpen;
  const rightPanelLabel =
    isRightPanelOpen && showRightPanelToggle
      ? "Hide right panel"
      : "Show right panel";
  const handleRightPanelTogglePointerDown = () => {
    preloadThreadSecondaryPanel();
    pressedWhileUnfocusedRef.current = !isFocused;
  };
  const handleRightPanelToggleClick = () => {
    const focusShowsPanel =
      isHostedSplitPane &&
      pressedWhileUnfocusedRef.current &&
      isWindowPanelOpen;
    pressedWhileUnfocusedRef.current = false;
    if (!focusShowsPanel) onToggleSecondaryPanel();
  };

  const rightPanelToggle = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn(
        RIGHT_PANEL_TOGGLE_BUTTON_CLASS,
        "relative",
        usesDesktopChrome && MACOS_WINDOW_NO_DRAG_CLASS,
        !showRightPanelToggle && "hidden",
      )}
      inert={!showRightPanelToggle}
      aria-label={
        panelShortcut
          ? `${rightPanelLabel} (${panelShortcut.label})`
          : rightPanelLabel
      }
      aria-keyshortcuts={panelShortcut?.ariaKeyshortcuts}
      aria-expanded={isRightPanelOpen}
      onPointerEnter={preloadThreadSecondaryPanel}
      onFocus={preloadThreadSecondaryPanel}
      onPointerDown={handleRightPanelTogglePointerDown}
      onClick={handleRightPanelToggleClick}
    >
      <Icon name={rightPanelIconName} />
      <AppCommandShortcutHint
        shortcut={panelShortcut}
        className={RIGHT_PANEL_TOGGLE_SHORTCUT_HINT_CLASS}
      />
    </Button>
  );

  const center = (
    <>
      <PluginThreadHeaderLeading
        threadId={threadId}
        isNarrow={usesResponsiveActionOverflow}
        className={cn(usesDesktopChrome && MACOS_WINDOW_NO_DRAG_CLASS)}
      />
      <div
        data-pane-header-focus-tab={
          isSplitPaneHeader && isFocused ? "" : undefined
        }
        className={cn(
          "relative min-w-0",
          isSplitPaneHeader &&
            "-my-1 -ml-2 flex items-center rounded-md px-2 py-1",
          isSplitPaneHeader && isFocused && CONTEXT_SELECTION_SURFACE_CLASS,
        )}
      >
        {isSplitPaneHeader && !isEditing ? (
          <PaneDragHandle
            onPointerDown={handleTitlePointerDown}
            usesDesktopChrome={usesDesktopChrome}
          />
        ) : null}
        {isSplitPaneHeader && !isEditing ? (
          <ThreadStatusDot dot={threadDot} className="mr-1.5" />
        ) : null}
        <TitleElement
          className={cn(
            "relative min-w-0 text-sm font-normal transition-colors",
            isEditing && "overflow-visible",
            isSplitPaneHeader &&
              !isFocused &&
              dimsInactiveSplits &&
              CONTEXT_INACTIVE_TEXT_CLASS,
            usesDesktopChrome && MACOS_WINDOW_NO_DRAG_CLASS,
            beginPaneDrag && !isEditing && "cursor-grab touch-none select-none",
          )}
          onDoubleClick={handleTitleDoubleClick}
          onPointerDown={beginPaneDrag ? handleTitlePointerDown : undefined}
        >
          {isEditing ? (
            editor
          ) : pluginTitle.kind === "loading" ? (
            <span aria-hidden className="invisible">
              {coreTitle}
            </span>
          ) : pluginTitleSlot === null ? (
            coreTitle
          ) : (
            <PluginThreadHeaderTitle
              slot={pluginTitleSlot}
              threadId={threadId}
              projectId={thread.projectId}
              environmentId={environmentId}
              fallback={coreTitle}
            />
          )}
        </TitleElement>
      </div>
      {hasPluginTrailing && !hidesChromeToggles && trailingFitsHeader ? (
        <PluginThreadHeaderTrailing
          threadId={threadId}
          placement={trailingPlacement}
          className={cn(usesDesktopChrome && MACOS_WINDOW_NO_DRAG_CLASS)}
        />
      ) : null}
      {actionsMenu == null ? null : (
        <span
          className={cn(
            "flex items-center",
            usesDesktopChrome && MACOS_WINDOW_NO_DRAG_CLASS,
          )}
        >
          {actionsMenu({
            includeResponsiveActions: usesResponsiveActionOverflow,
            headerActions,
            requestRename: startEditingFromMenu,
            onCloseAutoFocus,
          })}
        </span>
      )}
    </>
  );

  const actions = (
    <>
      <div
        className="flex items-center gap-1"
        data-thread-header-workflow-actions=""
      >
        {pluginActions}
        {!usesResponsiveActionOverflow && primaryAction ? (
          <span className="inline-flex" data-thread-header-responsive-action="">
            {secondaryActions.length > 0 ? (
              <SplitButton
                className={THREAD_HEADER_ACTION_BUTTON_CLASS}
                primaryAction={{
                  disabled: primaryAction.action.disabled,
                  label: primaryAction.action.label,
                  variant: primaryAction.action.variant,
                  onSelect: () => void primaryAction.action.run(),
                  content: (
                    <HeaderActionButtonContent action={primaryAction.action} />
                  ),
                }}
                primaryTooltip={primaryAction.action.detail}
                secondaryActions={secondaryActions.map(({ key, action }) => ({
                  id: key,
                  disabled: action.disabled,
                  label: action.label,
                  variant: action.variant,
                  onSelect: () => void action.run(),
                  content: (
                    <>
                      <Icon name={action.icon} aria-hidden="true" />
                      <ThreadActionLabel action={action} />
                    </>
                  ),
                }))}
              />
            ) : (
              <HeaderActionTooltip detail={primaryAction.action.detail}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={cn(
                    THREAD_HEADER_ACTION_BUTTON_CLASS,
                    primaryAction.action.variant === "destructive" &&
                      SPLIT_BUTTON_DESTRUCTIVE_CLASS,
                  )}
                  disabled={primaryAction.action.disabled}
                  onClick={() => void primaryAction.action.run()}
                >
                  <HeaderActionButtonContent action={primaryAction.action} />
                </Button>
              </HeaderActionTooltip>
            )}
          </span>
        ) : null}
      </div>
      <div
        className="ml-1 flex items-center gap-0.5"
        data-thread-header-pane-actions=""
      >
        <PaneMaximizeButton />
        {onClosePane ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              HEADER_PANE_ACTION_ICON_BUTTON_CLASS,
              CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS,
            )}
            aria-label="Close pane"
            onClick={onClosePane}
          >
            <Icon name="CloseThreadPane" />
          </Button>
        ) : null}
        {contextCardButton}
        {rightPanelToggle}
        {reservesWindowPanelToggle &&
        !isWindowPanelOpen &&
        !hidesChromeToggles ? (
          <span aria-hidden className={HEADER_ICON_BUTTON_CLASS} />
        ) : null}
      </div>
    </>
  );

  const header = (
    <AppPageHeader
      headerRef={headerRef}
      center={center}
      actions={actions}
      isWindowDragRegion={false}
      ownsWindowTopLeft={false}
      className={cn(isSplitPaneHeader && "z-[21]")}
    />
  );
  if (!hasPluginTrailing || hidesChromeToggles) return header;
  return (
    <div ref={measuredHeaderRef} className="shrink-0">
      {header}
      {trailingFitsHeader ? null : (
        <PluginThreadHeaderTrailing
          threadId={threadId}
          placement={trailingPlacement}
          className="justify-center border-b border-border/60 px-4 py-1"
        />
      )}
    </div>
  );
}
