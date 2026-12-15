import { useLayoutEffect, type RefObject } from "react";
import type { ExperimentalThreadSearchModeSearch } from "@get-bb/plugin-sdk/app";
import type { ExperimentalThreadSearchModeSlot } from "@/lib/plugin-slots";
import { PluginSlotMount } from "@/components/plugin/PluginSlotMount";

type SearchHookSourceProps = {
  searchRef: RefObject<ExperimentalThreadSearchModeSearch | null>;
};

const searchHookSources = new WeakMap<
  ExperimentalThreadSearchModeSlot,
  { Source: (props: SearchHookSourceProps) => null }
>();

function searchHookSource(mode: ExperimentalThreadSearchModeSlot) {
  const existing = searchHookSources.get(mode);
  if (existing !== undefined) return existing;
  function SearchHookSource({ searchRef }: SearchHookSourceProps) {
    const search = mode.useSearch();
    useLayoutEffect(() => {
      searchRef.current = search;
      return () => {
        searchRef.current = null;
      };
    }, [search, searchRef]);
    return null;
  }
  const host = { Source: SearchHookSource };
  searchHookSources.set(mode, host);
  return host;
}

export function threadSearchModeKey(mode: ExperimentalThreadSearchModeSlot) {
  return `${mode.pluginId}/${mode.id}`;
}

export function ThreadSearchModeSource({
  mode,
  searchRef,
}: {
  mode: ExperimentalThreadSearchModeSlot;
  searchRef: RefObject<ExperimentalThreadSearchModeSearch | null>;
}) {
  const host = searchHookSource(mode);
  return (
    <PluginSlotMount
      key={`${threadSearchModeKey(mode)}/${mode.generation}`}
      pluginId={mode.pluginId}
      slotKind="threadSearchMode"
      slotId={mode.id}
      crashFallback={null}
    >
      <host.Source searchRef={searchRef} />
    </PluginSlotMount>
  );
}
