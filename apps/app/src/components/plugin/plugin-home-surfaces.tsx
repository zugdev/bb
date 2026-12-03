import { useMemo } from "react";
import type {
  ExperimentalThreadSearch,
  ExperimentalAddProject,
  ExperimentalHomepageSectionInfo,
  ExperimentalHomepageSectionProps,
} from "@get-bb/plugin-sdk/app";
import {
  useAppCommandRunner,
  useAppCommandShortcut,
} from "@/components/commands/AppCommandProvider";
import { useQuickCreateProjectController } from "@/hooks/useQuickCreateProject";
import { usePluginSlots } from "@/lib/plugin-slots";
import {
  HOME_SECTION_PROJECT,
  PluginHomepageSection,
} from "./PluginHomepageSections";
import { usePluginId } from "@/components/plugin/plugin-context";
import { requestThreadSearch } from "@/lib/command-palette/thread-search-request";

export function useHomepageSectionInfos(): readonly ExperimentalHomepageSectionInfo[] {
  const { homepageSections } = usePluginSlots();
  return useMemo(
    () =>
      homepageSections.map((section) => ({
        pluginId: section.pluginId,
        id: section.id,
        title: section.title,
        experimental_placement: section.experimental_placement ?? null,
      })),
    [homepageSections],
  );
}

export function PluginHomepageSectionById({
  pluginId,
  sectionId,
}: ExperimentalHomepageSectionProps) {
  const section = usePluginSlots().homepageSections.find(
    (candidate) => candidate.pluginId === pluginId && candidate.id === sectionId,
  );
  return section === undefined ? null : (
    <PluginHomepageSection section={section} project={HOME_SECTION_PROJECT} />
  );
}

export function usePluginAddProject(): ExperimentalAddProject {
  const { isAvailable, isCreating, openCreateDialog } =
    useQuickCreateProjectController();
  return useMemo(
    () => ({ isAvailable, isCreating, open: openCreateDialog }),
    [isAvailable, isCreating, openCreateDialog],
  );
}

export function usePluginThreadSearch(): ExperimentalThreadSearch {
  const pluginId = usePluginId();
  const commandRunner = useAppCommandRunner();
  const shortcut = useAppCommandShortcut("thread.search");
  return useMemo(
    () => ({
      shortcut,
      open: (anchor, options) => {
        const mode = options?.experimental_mode;
        requestThreadSearch({
          modeKey: mode === undefined ? null : `${pluginId}/${mode}`,
          lifecycles:
            options?.experimental_lifecycles === undefined
              ? null
              : [...options.experimental_lifecycles],
        });
        commandRunner.dispatch("thread.search", anchor);
      },
    }),
    [commandRunner, pluginId, shortcut],
  );
}
