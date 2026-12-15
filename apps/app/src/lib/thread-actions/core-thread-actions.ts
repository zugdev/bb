import { useQueryClient } from "@tanstack/react-query";
import {
  experimental_THREAD_ACTION_GROUPS as GROUPS,
  type PluginThreadAction,
  type PluginThreadActionDataInput,
  type PluginThreadActionItemInput,
  type PluginThreadActionTarget,
} from "@get-bb/plugin-sdk";
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { isArchivableThread, type ThreadListEntry } from "@bb/domain";
import coreThreadActions from "@/core-contributions/thread-actions";
import { collectCoreContributionSlots } from "@/lib/core-contributions";
import { lookupCachedThread } from "@/lib/cached-thread";
import { showMutationErrorToast } from "@/lib/mutation-errors";
import {
  formatSnoozeWake,
  SNOOZE_PRESETS,
  snoozePresetUntil,
} from "@/lib/snooze";
import { showUndoToast } from "@/components/ui/undo-toast";
import { useThreadEntriesById } from "@/components/thread/ThreadStatusDot";
import { useShowsBundledThreadList } from "@/components/sidebar/threadListProvider";

type CoreThreadActionSlot = ReturnType<
  typeof collectCoreContributionSlots<"threadActions">
>[number];

interface GatedData {
  inner: unknown;
  visible: (thread: PluginThreadActionTarget) => boolean;
}

function gateThreadAction(
  slot: CoreThreadActionSlot,
  useVisibility: () => (thread: PluginThreadActionTarget) => boolean,
): CoreThreadActionSlot {
  const { useData, item, experimental_bulkItem } = slot;
  return {
    ...slot,
    useData: (input: PluginThreadActionDataInput): GatedData => ({
      inner: useData?.(input),
      visible: useVisibility(),
    }),
    item: (input) => {
      const data = input.data as GatedData;
      if (!data.visible(input.thread)) return null;
      return item({ ...input, data: data.inner });
    },
    ...(experimental_bulkItem === undefined
      ? {}
      : {
          experimental_bulkItem: (input) => {
            const data = input.data as GatedData;
            const threads = input.threads.filter(data.visible);
            if (threads.length === 0) return null;
            return experimental_bulkItem({
              ...input,
              threads,
              data: data.inner,
            });
          },
        }),
  };
}

function usePinVisibility(): (thread: PluginThreadActionTarget) => boolean {
  const showsPins = useShowsBundledThreadList();
  return () => showsPins;
}

function useArchiveVisibility(): (thread: PluginThreadActionTarget) => boolean {
  const queryClient = useQueryClient();
  return (thread) => {
    if (thread.archivedAt !== null) return true;
    const cached = lookupCachedThread(queryClient, thread.id);
    return cached === null || isArchivableThread(cached);
  };
}

async function runForEach(
  threads: readonly PluginThreadActionTarget[],
  run: (thread: PluginThreadActionTarget, index: number) => Promise<unknown>,
  fallbackMessage: string,
): Promise<boolean> {
  const results = await Promise.allSettled(threads.map(run));
  const failure = results.find((result) => result.status === "rejected");
  if (failure !== undefined) {
    showMutationErrorToast({ error: failure.reason, fallbackMessage });
  }
  return failure === undefined;
}

const UNSNOOZE_CHOICE = "unsnooze";

function snoozeAction(
  threads: readonly PluginThreadActionTarget[],
  entries: ReadonlyMap<string, ThreadListEntry>,
  sdk: PluginThreadActionItemInput<unknown>["sdk"],
): PluginThreadAction {
  const now = Date.now();
  const wakes = threads.map((thread) => {
    const until = entries.get(thread.id)?.snoozedUntil ?? null;
    return until !== null && until > now ? until : null;
  });
  const sharedWake = wakes.every((wake) => wake === wakes[0])
    ? (wakes[0] ?? null)
    : null;
  const anySnoozed = wakes.some((wake) => wake !== null);
  return {
    label: "Snooze",
    ...(sharedWake === null
      ? {}
      : { detail: `until ${formatSnoozeWake(sharedWake, now)}` }),
    icon: "AlarmClock",
    choices: {
      items: [
        ...SNOOZE_PRESETS.map((preset) => ({
          id: preset.id,
          label: preset.label,
          selected: false,
        })),
        ...(anySnoozed
          ? [{ id: UNSNOOZE_CHOICE, label: "Unsnooze", selected: false }]
          : []),
      ],
    },
    run: async ({ value }) => {
      const until =
        value === UNSNOOZE_CHOICE
          ? null
          : snoozePresetUntil(String(value), Date.now());
      if (until === null && value !== UNSNOOZE_CHOICE) return;
      const snoozed = await runForEach(
        threads,
        (thread) =>
          sdk.threads.experimental_snooze({ threadId: thread.id, until }),
        until === null
          ? "Failed to unsnooze thread."
          : "Failed to snooze thread.",
      );
      if (!snoozed || until === null) return;
      showUndoToast(
        threads.length === 1 ? "Thread snoozed" : "Threads snoozed",
        {
          description: `Until ${formatSnoozeWake(until, Date.now())}`,
          undo: () =>
            void runForEach(
              threads,
              (thread, index) =>
                sdk.threads.experimental_snooze({
                  threadId: thread.id,
                  until: wakes[index] ?? null,
                }),
              "Failed to unsnooze thread.",
            ),
        },
      );
    },
  };
}

const appThreadActions = definePluginApp((app) => {
  app.slots.experimental_threadAction({
    id: "snooze",
    group: GROUPS.state,
    order: 40,
    title: "Snooze",
    icon: "AlarmClock",
    useData: useThreadEntriesById,
    item: ({ thread, data, sdk }) =>
      thread.isHidden && (data.get(thread.id)?.snoozedUntil ?? null) === null
        ? null
        : snoozeAction([thread], data, sdk),
    experimental_bulkItem: ({ threads, data, sdk }) =>
      snoozeAction(threads, data, sdk),
  });
});

const VISIBILITY_GATES: Readonly<
  Record<string, () => (thread: PluginThreadActionTarget) => boolean>
> = {
  pin: usePinVisibility,
  archive: useArchiveVisibility,
};

export const CORE_THREAD_ACTIONS: readonly CoreThreadActionSlot[] = [
  ...collectCoreContributionSlots(coreThreadActions, "threadActions").map(
    (slot) => {
      const gate = VISIBILITY_GATES[slot.id];
      return gate === undefined ? slot : gateThreadAction(slot, gate);
    },
  ),
  ...collectCoreContributionSlots(appThreadActions, "threadActions"),
];
