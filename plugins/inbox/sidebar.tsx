import {
  useMemo,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  closestCenter,
  DndContext,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  experimental_Icon as Icon,
  experimental_useOwnTab,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  experimental_useSidebarNavigation,
  experimental_useSidebarThreads,
  experimental_useThreadActions,
  experimental_useThreadSearch,
  useBbContext,
  useBbNavigate,
  useSdk,
  type PluginSidebarProject,
  type PluginSidebarThread,
  type PluginThreadActionTarget,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@bb/shared-ui/lib/utils";
import { CHROME_SECTION_LABEL_CLASS } from "@bb/shared-ui/chrome-style-tokens";
import { formatCompactRelativeTime } from "@bb/shared-ui/info-list-row";
import {
  useActionTarget,
  ARCHIVE_ACTION_KEYS,
  INBOX_PANEL_PATH,
  InboxProjectLabel,
  blitzSwitch,
  mergedSwitch,
  newestFirstSwitch,
  SnoozeMenu,
  useInbox,
  type InboxSwitch,
} from "./inbox";
import {
  arrivedAt,
  formatSnoozeWake,
  groupByProject,
  liveThreadDescendants,
  mergedActiveThreads,
  moveProject,
  projectNeighbors,
  threadDot,
  type ProjectGroup,
  type InboxSections,
  type ThreadDescendants,
  type ThreadDot,
} from "./queue";
import {
  otherServersContract,
  type OtherServerThreads,
} from "./other-servers-contract";
import { useRefetchWhileVisible, useSetArchived } from "./other-server-panel";
import {
  NEW_THREAD_ID,
  OTHER_SERVER_PANEL_PATH,
  otherServerSubPath,
  parseOtherServerSubPath,
} from "./other-server-route";
import { ActivityMotion } from "@/components/ui/activity-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface InboxSectionSpec {
  key: keyof InboxSections | "active";
  label: string;
  collapsedByDefault: boolean;
}

const SNOOZED_SECTION: InboxSectionSpec = {
  key: "snoozed",
  label: "Snoozed",
  collapsedByDefault: true,
};

const SPLIT_SECTIONS: readonly InboxSectionSpec[] = [
  { key: "needsYou", label: "Needs you", collapsedByDefault: false },
  { key: "working", label: "Working", collapsedByDefault: false },
  SNOOZED_SECTION,
];

const MERGED_SECTIONS: readonly InboxSectionSpec[] = [
  { key: "active", label: "Active", collapsedByDefault: false },
  SNOOZED_SECTION,
];

const ROW_ACTION_BUTTON_CLASS =
  "flex size-6 items-center justify-center rounded-md text-muted-foreground pointer-coarse:size-9 hover:bg-state-hover hover:text-foreground";

const SECTION_BUTTON_CLASS = cn(
  CHROME_SECTION_LABEL_CLASS,
  "flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left hover:bg-state-hover",
);

const ROW_BUTTON_CLASS =
  "flex w-full min-w-0 items-center gap-2 min-h-8 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const SHOW_MORE_BUTTON_CLASS =
  "w-full rounded-md px-2 py-1 text-left text-sm text-muted-foreground hover:bg-state-hover";

const STATUS_DOTS: Record<ThreadDot, { className: string; label: string }> = {
  working: { className: "bg-muted-foreground", label: "Working" },
  done: { className: "bg-success", label: "Finished, unread" },
  waiting: { className: "bg-warning", label: "Waiting for you" },
  failed: { className: "bg-destructive", label: "Failed" },
};

function ThreadStatusDot({ dot }: { dot: ThreadDot | null }) {
  if (dot === null) return null;
  const { className, label } = STATUS_DOTS[dot];
  return (
    <span
      role="img"
      aria-label={label}
      className="relative inline-flex size-2 shrink-0"
    >
      {dot === "working" ? (
        <ActivityMotion
          motion="pulse"
          className={cn("absolute inset-0 rounded-full opacity-60", className)}
        />
      ) : null}
      <span className={cn("relative size-2 rounded-full", className)} />
    </span>
  );
}

export function InboxSidebarList({
  activeThreadId,
  onNavigate,
}: PluginThreadListProps) {
  const { sections, queue, now, threads, projects } = useInbox();
  const ownTab = experimental_useOwnTab(INBOX_PANEL_PATH);
  const navigate = useBbNavigate();
  const descendants = useMemo(() => liveThreadDescendants(threads), [threads]);
  const merged = mergedSwitch.use();
  const newestFirst = newestFirstSwitch.use();
  const projectOrder = useMemo(
    () => projects.map((project) => project.id),
    [projects],
  );
  const sectionSpecs = merged ? MERGED_SECTIONS : SPLIT_SECTIONS;
  const sectionThreadsByKey = useMemo(
    () => ({
      ...sections,
      active: merged
        ? mergedActiveThreads(sections, newestFirst, projectOrder)
        : [],
    }),
    [merged, newestFirst, projectOrder, sections],
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        [...SPLIT_SECTIONS, ...MERGED_SECTIONS]
          .filter((spec) => spec.collapsedByDefault)
          .map((spec) => spec.key),
      ),
  );
  const open = (thread: PluginSidebarThread, event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey) {
      navigate.toThread(thread.id, { experimental_tab: true });
    } else {
      ownTab.show({
        kind: "thread",
        projectId: thread.projectId,
        threadId: thread.id,
      });
    }
    onNavigate();
  };
  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <nav aria-label="Inbox" className="flex flex-col gap-1 px-2">
      <ToolsGroup />
      {queue.length === 0 ? (
        <div className="flex flex-col items-center gap-1 px-2 py-6 text-center text-sm text-muted-foreground">
          <Icon name="Inbox" className="size-5" />
          <span>All caught up</span>
          {sections.working.length > 0 ? (
            <span className="text-xs">
              {sections.working.length}{" "}
              {sections.working.length === 1 ? "agent" : "agents"} working
            </span>
          ) : null}
        </div>
      ) : null}
      {sectionSpecs.map((spec) => {
        const sectionThreads = sectionThreadsByKey[spec.key];
        if (sectionThreads.length === 0) return null;
        const isCollapsed = collapsed.has(spec.key);
        return (
          <section key={spec.key} aria-label={spec.label}>
            <button
              type="button"
              aria-expanded={!isCollapsed}
              className={SECTION_BUTTON_CLASS}
              onClick={() => toggle(spec.key)}
            >
              <span className="truncate">{spec.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {sectionThreads.length}
              </span>
              <Icon
                name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                className="ml-auto size-3.5"
              />
            </button>
            {isCollapsed ? null : (
              <SortableProjectGroups
                groups={groupByProject(sectionThreads)}
                projects={projects}
                renderGroup={(group, dragHandle) => {
                  const projectKey = `${spec.key}:project:${group.projectId}`;
                  const isProjectCollapsed = collapsed.has(projectKey);
                  return (
                    <>
                      <button
                        type="button"
                        aria-expanded={!isProjectCollapsed}
                        className="flex w-full touch-manipulation items-center gap-1.5 rounded-md px-2 pt-1 text-left text-2xs hover:bg-state-hover"
                        onClick={() => toggle(projectKey)}
                        {...dragHandle}
                      >
                        <InboxProjectLabel
                          projectId={group.projectId}
                          projects={projects}
                        />
                        <span className="tabular-nums text-muted-foreground">
                          {group.threads.length}
                        </span>
                        {isProjectCollapsed ? (
                          <Icon
                            name="ChevronRight"
                            className="size-3 text-muted-foreground"
                          />
                        ) : null}
                      </button>
                      {isProjectCollapsed ? null : (
                        <ul className="flex flex-col">
                          {group.threads.map((thread) => (
                            <InboxRow
                              key={thread.id}
                              thread={thread}
                              projects={null}
                              isCurrent={thread.id === activeThreadId}
                              trailing={
                                spec.key === "snoozed" &&
                                thread.experimental_snoozedUntil !== null
                                  ? formatSnoozeWake(
                                      thread.experimental_snoozedUntil,
                                      now,
                                    )
                                  : formatCompactRelativeTime({
                                      timestamp: arrivedAt(thread),
                                      now,
                                    })
                              }
                              dot={threadDot(thread, descendants)}
                              onOpen={(event) => open(thread, event)}
                            />
                          ))}
                        </ul>
                      )}
                    </>
                  );
                }}
              />
            )}
          </section>
        );
      })}
      <OtherServerSections onNavigate={onNavigate} />
      <ArchivedInboxSection
        activeThreadId={activeThreadId}
        projects={projects}
        now={now}
        descendants={descendants}
        onOpen={open}
      />
    </nav>
  );
}

type DragHandleProps = NonNullable<ReturnType<typeof useSortable>["listeners"]>;

function SortableProjectGroups({
  groups,
  projects,
  renderGroup,
}: {
  groups: readonly ProjectGroup[];
  projects: readonly PluginSidebarProject[];
  renderGroup: (group: ProjectGroup, dragHandle: DragHandleProps) => ReactNode;
}) {
  const sdk = useSdk();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 300, tolerance: 6 },
    }),
  );
  const personalProjectIds = new Set(
    projects
      .filter((project) => project.isPersonal)
      .map((project) => project.id),
  );
  const shownIds = groups.map((group) => group.projectId);
  const [movedOrder, setMovedOrder] = useState<{
    basis: string;
    ids: string[];
  } | null>(null);
  const basis = shownIds.join(",");
  const orderedIds =
    movedOrder !== null && movedOrder.basis === basis
      ? movedOrder.ids
      : shownIds;
  const groupsById = new Map(groups.map((group) => [group.projectId, group]));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    const movedId = String(active.id);
    const ids = moveProject(orderedIds, movedId, String(over.id));
    const neighbors = projectNeighbors(
      ids.filter((id) => !personalProjectIds.has(id)),
      movedId,
    );
    setMovedOrder({ basis, ids });
    sdk.projects.reorder({ projectId: movedId, ...neighbors }).catch(() => {
      setMovedOrder(null);
      toast.error("Failed to reorder project.");
    });
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
    >
      <SortableContext
        items={orderedIds}
        strategy={verticalListSortingStrategy}
      >
        <div className="flex flex-col gap-1">
          {orderedIds.map((projectId) => {
            const group = groupsById.get(projectId);
            if (group === undefined) return null;
            return (
              <SortableProjectGroup
                key={projectId}
                projectId={projectId}
                disabled={personalProjectIds.has(projectId)}
              >
                {(dragHandle) => renderGroup(group, dragHandle)}
              </SortableProjectGroup>
            );
          })}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function SortableProjectGroup({
  projectId,
  disabled,
  children,
}: {
  projectId: string;
  disabled: boolean;
  children: (dragHandle: DragHandleProps) => ReactNode;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: projectId, disabled });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "relative z-10 opacity-80")}
    >
      {children(listeners ?? {})}
    </div>
  );
}

const TOOL_PANEL_IDS = ["assistant/finances", "token-usage/token-usage"];
const TOOLS_OPEN_STORAGE_KEY = "bb.inbox.toolsOpen";

function ToolsGroup() {
  const [open, setOpen] = useState(
    () => localStorage.getItem(TOOLS_OPEN_STORAGE_KEY) === "true",
  );
  const navigation = experimental_useSidebarNavigation();
  const panels = navigation.items.filter((item) =>
    TOOL_PANEL_IDS.includes(item.id),
  );
  const toggle = () => {
    localStorage.setItem(TOOLS_OPEN_STORAGE_KEY, String(!open));
    setOpen(!open);
  };
  return (
    <section aria-label="Tools">
      <button
        type="button"
        aria-expanded={open}
        className={SECTION_BUTTON_CLASS}
        onClick={toggle}
      >
        <span className="truncate">Tools</span>
        <Icon
          name={open ? "ChevronDown" : "ChevronRight"}
          className="ml-auto size-3.5"
        />
      </button>
      {open ? (
        <div className="flex flex-col">
          <ToolSwitch
            toolSwitch={blitzSwitch}
            icon="Zap"
            label="Blitz"
            onTitle="Blitz on: answering a thread opens the next one"
            offTitle="Blitz off: stay on a thread after answering it"
          />
          <ToolSwitch
            toolSwitch={newestFirstSwitch}
            icon="ArrowUpDown"
            label="Newest first"
            onTitle="Newest threads on top"
            offTitle="Oldest threads on top"
          />
          <ToolSwitch
            toolSwitch={mergedSwitch}
            icon="Layers"
            label="One list"
            onTitle="Waiting and working threads share one list"
            offTitle="Waiting and working threads in separate sections"
          />
          {panels.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={
                navigation.activeItemId === item.id ? "page" : undefined
              }
              className={cn(
                SECTION_BUTTON_CLASS,
                "aria-[current=page]:bg-state-active",
              )}
              onClick={() =>
                navigation.actions.activate(item.id, { target: "current" })
              }
            >
              <Icon
                name={
                  item.icon.kind === "plugin" && item.icon.icon !== null
                    ? item.icon.icon
                    : "Inbox"
                }
                className="size-3.5 text-muted-foreground"
              />
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ToolSwitch({
  toolSwitch,
  icon,
  label,
  onTitle,
  offTitle,
}: {
  toolSwitch: InboxSwitch;
  icon: string;
  label: string;
  onTitle: string;
  offTitle: string;
}) {
  const on = toolSwitch.use();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={on ? onTitle : offTitle}
      className={SECTION_BUTTON_CLASS}
      onClick={() => toolSwitch.set(!on)}
    >
      <Icon
        name={icon}
        className={cn(
          "size-3.5",
          on ? "text-warning" : "text-muted-foreground",
        )}
      />
      <span className="truncate">{label}</span>
      <span className="ml-auto tabular-nums text-muted-foreground">
        {on ? "On" : "Off"}
      </span>
    </button>
  );
}

const OTHER_SERVER_STEP = 10;
const OTHER_SERVER_REFRESH_MS = 60_000;
const OTHER_SERVER_CLOSED_STORAGE_PREFIX = "bb.inbox.otherServerClosed.";

function OtherServerSections({ onNavigate }: { onNavigate: () => void }) {
  const { data: names } = experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerNames",
    input: null,
  });
  return names?.map((name) => (
    <OtherServerSection key={name} name={name} onNavigate={onNavigate} />
  ));
}

function useOtherServerThreads(
  server: string,
  archived: boolean,
  enabled: boolean,
) {
  const { data, error, refetch } = experimental_useRpcQuery({
    contract: otherServersContract,
    method: "otherServerThreads",
    input: { server, archived },
    enabled,
  });
  useRefetchWhileVisible(
    refetch,
    OTHER_SERVER_REFRESH_MS,
    enabled && !archived,
  );
  const failure = data?.error ?? (data === undefined ? error?.message : null);
  return {
    data: failure ? undefined : data,
    failure: failure ?? null,
    needsPairingCode: data?.needsPairingCode ?? false,
  };
}

function OtherServerPairingForm({ server }: { server: string }) {
  const [code, setCode] = useState("");
  const { mutate, isPending } = experimental_useRpcMutation({
    contract: otherServersContract,
    method: "pairOtherServer",
  });
  const pair = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const { error } = await mutate({ server, code });
      if (error !== null) throw new Error(error);
    } catch (error) {
      toast.error(`Couldn't sign in to ${server}`, {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };
  return (
    <form className="flex flex-col gap-1.5 py-1 pr-2 pl-7" onSubmit={pair}>
      <p className="text-sm text-muted-foreground">
        Enter a code from Settings → Mobile → Add mobile device on that server.
      </p>
      <div className="flex gap-1.5">
        <Input
          aria-label={`Pairing code for ${server}`}
          placeholder="XXXX-XXXX"
          className="h-7 min-w-0 text-sm"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <Button
          type="submit"
          size="sm"
          className="h-7"
          disabled={isPending || code.trim() === ""}
        >
          Sign in
        </Button>
      </div>
    </form>
  );
}

function OtherServerSection({
  name,
  onNavigate,
}: {
  name: string;
  onNavigate: () => void;
}) {
  const storageKey = OTHER_SERVER_CLOSED_STORAGE_PREFIX + name;
  const [open, setOpen] = useState(
    () => localStorage.getItem(storageKey) !== "true",
  );
  const [archivedOpen, setArchivedOpen] = useState(false);
  const { needsPairingCode, ...live } = useOtherServerThreads(
    name,
    false,
    open,
  );
  const { data: archivedData, failure: archivedFailure } =
    useOtherServerThreads(name, true, open && archivedOpen);
  const navigate = useBbNavigate();
  const { setArchived } = useSetArchived();
  const toggle = () => {
    localStorage.setItem(storageKey, String(open));
    setOpen(!open);
  };
  const openThread = (threadId: string) => {
    navigate.toPluginPanel(OTHER_SERVER_PANEL_PATH, {
      subPath: otherServerSubPath({ server: name, threadId }),
    });
    onNavigate();
  };
  return (
    <section aria-label={name}>
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          aria-expanded={open}
          className={SECTION_BUTTON_CLASS}
          onClick={toggle}
        >
          <span className="truncate">{name}</span>
          {live.data === undefined ? null : (
            <span className="tabular-nums text-muted-foreground">
              {live.data.threads.length}
            </span>
          )}
          <Icon
            name={open ? "ChevronDown" : "ChevronRight"}
            className="ml-auto size-3.5"
          />
        </button>
        <button
          type="button"
          aria-label={`New thread on ${name}`}
          title={`New thread on ${name}`}
          className={ROW_ACTION_BUTTON_CLASS}
          onClick={() => openThread(NEW_THREAD_ID)}
        >
          <Icon name="Plus" className="size-3.5" />
        </button>
      </div>
      {open && needsPairingCode ? (
        <OtherServerPairingForm server={name} />
      ) : null}
      {open && !needsPairingCode ? (
        <OtherServerThreadList
          server={name}
          {...live}
          emptyLabel="No open threads"
          archiveAction={{ label: "Archive", icon: "Archive" }}
          onOpen={openThread}
          onArchiveToggle={(threadId) =>
            void setArchived({ server: name, threadId }, true)
          }
        />
      ) : null}
      {open && live.failure === null ? (
        <button
          type="button"
          aria-expanded={archivedOpen}
          className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 pl-7 text-left text-2xs text-muted-foreground hover:bg-state-hover"
          onClick={() => setArchivedOpen(!archivedOpen)}
        >
          Archived
          <Icon
            name={archivedOpen ? "ChevronDown" : "ChevronRight"}
            className="size-3"
          />
        </button>
      ) : null}
      {open && live.failure === null && archivedOpen ? (
        <OtherServerThreadList
          server={name}
          data={archivedData}
          failure={archivedFailure}
          emptyLabel="Nothing archived"
          archiveAction={{ label: "Unarchive", icon: "ArchiveRestore" }}
          onOpen={openThread}
          onArchiveToggle={(threadId) =>
            void setArchived({ server: name, threadId }, false)
          }
        />
      ) : null}
    </section>
  );
}

function OtherServerThreadList({
  server,
  data,
  failure,
  emptyLabel,
  archiveAction,
  onOpen,
  onArchiveToggle,
}: {
  server: string;
  data: OtherServerThreads | undefined;
  failure: string | null;
  emptyLabel: string;
  archiveAction: { label: string; icon: string };
  onOpen: (threadId: string) => void;
  onArchiveToggle: (threadId: string) => void;
}) {
  const { experimental_pluginPanel: panel } = useBbContext();
  const shown =
    panel?.path === OTHER_SERVER_PANEL_PATH
      ? parseOtherServerSubPath(panel.subPath)
      : null;
  const [visibleCount, setVisibleCount] = useState(OTHER_SERVER_STEP);
  if (data === undefined || data.threads.length === 0) {
    return (
      <p className="py-1 pr-2 pl-7 text-sm text-muted-foreground">
        {failure ?? (data === undefined ? "Loading…" : emptyLabel)}
      </p>
    );
  }
  return (
    <ul className="flex flex-col">
      {data.threads.slice(0, visibleCount).map((thread) => (
        <ThreadRow
          key={thread.id}
          isCurrent={shown?.server === server && shown.threadId === thread.id}
          dot={thread.dot}
          trailing={formatCompactRelativeTime({
            timestamp: thread.timestamp,
            now: data.readAt,
          })}
          actions={
            <button
              type="button"
              aria-label={`${archiveAction.label} ${thread.title}`}
              className={ROW_ACTION_BUTTON_CLASS}
              onClick={() => onArchiveToggle(thread.id)}
            >
              <Icon name={archiveAction.icon} className="size-3.5" />
            </button>
          }
          onOpen={() => onOpen(thread.id)}
        >
          <span className="truncate">{thread.title}</span>
        </ThreadRow>
      ))}
      {data.threads.length > visibleCount ? (
        <li>
          <button
            type="button"
            className={SHOW_MORE_BUTTON_CLASS}
            onClick={() => setVisibleCount(visibleCount + OTHER_SERVER_STEP)}
          >
            Show more
          </button>
        </li>
      ) : null}
    </ul>
  );
}

const ARCHIVED_INBOX_STEP = 10;

function ArchivedThreads({
  activeThreadId,
  projects,
  now,
  descendants,
  onOpen,
}: {
  activeThreadId: string | null;
  projects: readonly PluginSidebarProject[];
  now: number;
  descendants: ThreadDescendants;
  onOpen: (thread: PluginSidebarThread, event: MouseEvent) => void;
}) {
  const { threads, experimental_archived: archived } =
    experimental_useSidebarThreads({ experimental_lifecycles: ["archived"] });
  const rootThreads = useMemo(
    () =>
      threads
        .filter(
          (thread) =>
            thread.isArchived &&
            thread.parentThreadId === null &&
            !thread.isHidden,
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [threads],
  );
  const [visibleCount, setVisibleCount] = useState(ARCHIVED_INBOX_STEP);
  const hasMore =
    rootThreads.length > visibleCount || archived?.hasNextPage === true;
  const showMore = () => {
    const nextCount = visibleCount + ARCHIVED_INBOX_STEP;
    setVisibleCount(nextCount);
    if (nextCount >= rootThreads.length && archived?.hasNextPage) {
      void archived.fetchNextPage();
    }
  };
  return (
    <ul className="flex flex-col">
      {archived === null || archived.status !== "ready" ? (
        <li className="px-2 py-1 text-sm text-muted-foreground">
          {archived?.status === "error" ? "Could not load" : "Loading…"}
        </li>
      ) : rootThreads.length === 0 ? (
        <li className="px-2 py-1 text-sm text-muted-foreground">
          Nothing archived
        </li>
      ) : null}
      {rootThreads.slice(0, visibleCount).map((thread) => (
        <InboxRow
          key={thread.id}
          thread={thread}
          projects={projects}
          isCurrent={thread.id === activeThreadId}
          trailing={formatCompactRelativeTime({
            timestamp: thread.updatedAt,
            now,
          })}
          dot={threadDot(thread, descendants)}
          onOpen={(event) => onOpen(thread, event)}
        />
      ))}
      {hasMore ? (
        <li>
          <button
            type="button"
            disabled={archived?.isFetchingNextPage === true}
            className={SHOW_MORE_BUTTON_CLASS}
            onClick={showMore}
          >
            {archived?.isFetchingNextPage ? "Loading…" : "Show more"}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function ArchivedInboxSection(props: {
  activeThreadId: string | null;
  projects: readonly PluginSidebarProject[];
  now: number;
  descendants: ThreadDescendants;
  onOpen: (thread: PluginSidebarThread, event: MouseEvent) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const threadSearch = experimental_useThreadSearch();
  return (
    <section aria-label="Archived">
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          aria-expanded={isExpanded}
          className={SECTION_BUTTON_CLASS}
          onClick={() => setIsExpanded((current) => !current)}
        >
          <span className="truncate">Archived</span>
          <Icon
            name={isExpanded ? "ChevronDown" : "ChevronRight"}
            className="ml-auto size-3.5"
          />
        </button>
        <button
          type="button"
          aria-label="Search archived threads"
          title="Search archived threads"
          className={ROW_ACTION_BUTTON_CLASS}
          onClick={(event) =>
            threadSearch.open(event.currentTarget, {
              experimental_lifecycles: ["archived"],
            })
          }
        >
          <Icon name="Search" className="size-3.5" />
        </button>
      </div>
      {isExpanded ? <ArchivedThreads {...props} /> : null}
    </section>
  );
}

function ThreadRow({
  threadId,
  isCurrent,
  dot,
  trailing,
  actions,
  onOpen,
  children,
}: {
  threadId?: string;
  isCurrent: boolean;
  dot: ThreadDot | null;
  trailing: string;
  actions: ReactNode;
  onOpen: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <li className="group relative pointer-coarse:flex pointer-coarse:items-center">
      <button
        type="button"
        data-thread-id={threadId}
        aria-current={isCurrent ? "true" : undefined}
        className={cn(ROW_BUTTON_CLASS, isCurrent && "bg-sidebar-accent")}
        onClick={onOpen}
      >
        <span className="flex size-3 shrink-0 items-center justify-center">
          <ThreadStatusDot dot={dot} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">{children}</span>
        <span className="shrink-0 text-2xs tabular-nums text-muted-foreground pointer-fine:group-hover:invisible pointer-fine:group-focus-within:invisible pointer-fine:group-has-data-[state=open]:invisible">
          {trailing}
        </span>
      </button>
      <div className="absolute inset-y-0 right-1 hidden items-center group-focus-within:flex group-hover:flex group-has-data-[state=open]:flex pointer-coarse:static pointer-coarse:flex">
        {actions}
      </div>
    </li>
  );
}

function InboxRow({
  thread,
  projects,
  isCurrent,
  trailing,
  dot,
  onOpen,
}: {
  thread: PluginSidebarThread;
  projects: readonly PluginSidebarProject[] | null;
  isCurrent: boolean;
  trailing: string;
  dot: ThreadDot | null;
  onOpen: (event: MouseEvent) => void;
}) {
  const target = useActionTarget(thread);
  return (
    <ThreadRow
      threadId={thread.id}
      isCurrent={isCurrent}
      dot={dot}
      trailing={trailing}
      onOpen={onOpen}
      actions={
        <>
          {thread.archivedAt === null ? (
            <SnoozeMenu thread={target}>
              <button
                type="button"
                aria-label={`Snooze ${thread.displayTitle}`}
                className={ROW_ACTION_BUTTON_CLASS}
              >
                <Icon name="AlarmClock" className="size-3.5" />
              </button>
            </SnoozeMenu>
          ) : null}
          <ArchiveToggleButton target={target} title={thread.displayTitle} />
        </>
      }
    >
      {projects === null ? null : (
        <InboxProjectLabel
          projectId={thread.projectId}
          projects={projects}
          className="text-2xs leading-4"
        />
      )}
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate">{thread.displayTitle}</span>
        {thread.experimental_incognito ? (
          <span
            role="img"
            aria-label="Incognito"
            title="Incognito"
            className="flex shrink-0 text-muted-foreground"
          >
            <Icon name="Incognito" className="size-3.5" />
          </span>
        ) : null}
      </span>
    </ThreadRow>
  );
}

function ArchiveToggleButton({
  target,
  title,
}: {
  target: PluginThreadActionTarget;
  title: string;
}) {
  const [archive] = experimental_useThreadActions(target, {
    keys: ARCHIVE_ACTION_KEYS,
  });
  if (archive === undefined) return null;
  const { label, icon, disabled } = archive.action;
  return (
    <button
      type="button"
      aria-label={`${label} ${title}`}
      disabled={disabled}
      className={ROW_ACTION_BUTTON_CLASS}
      onClick={() => void archive.action.run()}
    >
      <Icon name={icon} className="size-3.5" />
    </button>
  );
}
