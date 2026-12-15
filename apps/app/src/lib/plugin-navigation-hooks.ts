import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate, type NavigateFunction } from "react-router-dom";
import type {
  BbNavigate,
  ExperimentalPluginActionContext,
  ExperimentalSettingsTarget,
  PluginBrowserBbSdk,
} from "@get-bb/plugin-sdk";
import { usePluginId } from "@/components/plugin/plugin-context";
import { BbHttpError, sdk } from "@/lib/sdk";
import { getPluginBoundSdk } from "@/lib/plugin-bound-sdk";
import {
  getPluginPanelRoutePath,
  getProjectComposeRoutePath,
  getThreadLocationPath,
} from "@/lib/route-paths";
import {
  RouteNavigationCallbackContext,
  useImmediateRouteNavigate,
} from "@/components/ui/app-route-anchor";
import { useStore } from "jotai";
import { useRouteState } from "@/hooks/useRouteState";
import { useTimelinePaneThreadId } from "@/lib/timeline-viewport";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import { getThreadConversationCollapsedAtom } from "@/components/secondary-panel/threadSecondaryPanelAtoms";
import { threadDetailBootstrapQueryOptions } from "@/hooks/queries/thread-queries";
import { lookupCachedThread } from "@/lib/cached-thread";
import { openThread, type OpenThreadArgs } from "@/lib/split-layout/openThread";
import { openNewThread } from "@/lib/split-layout/openNewThread";
import { findPaneByThread } from "@/lib/split-layout";
import { splitLayoutAtom } from "@/lib/split-layout/atoms";
import {
  activeTabAcceptsContent,
  openThreadInTab,
} from "@/lib/split-layout/tabs";
import { useOptionalPaneContext } from "@/views/thread-detail/PaneContext";
import { openComposeTab } from "@/views/thread-detail/splitThreadNavigation";
import {
  getSettingsTargetPath,
  isSettingsSectionId,
  type SettingsTarget,
} from "@/components/settings/settings-sections";
import {
  useAppNavigationHost,
  type ResolvedAppNavigationHostCapabilities,
} from "@/lib/app-navigation-host";
import {
  normalizeExperimentalFileOpenOptions,
  normalizeExperimentalFilePreviewOptions,
} from "@/lib/live-file-navigation";
import {
  createPluginPanelController,
  createRetiredOpenPanel,
  withRetiredPanelAlias,
} from "@/lib/plugin-panel-controller";
import { getActiveComposerHandle } from "@/lib/active-composer";
import { initialPromptSeedFromComposer } from "@/lib/initial-prompt-seed";
import { bindThreadRequests } from "@/lib/thread-requests";
import { openPluginManagement } from "@/lib/plugin-management-navigation";

export function useSdk(): PluginBrowserBbSdk {
  const pluginId = usePluginId();
  const queryClient = useQueryClient();
  return getPluginBoundSdk(sdk, pluginId, queryClient);
}

export type BindPluginActionContext = (
  pluginId: string,
  host: () => ResolvedAppNavigationHostCapabilities,
) => ExperimentalPluginActionContext;

interface BbNavigateDeps {
  navigate: NavigateFunction;
  navigateRoute: ReturnType<typeof useImmediateRouteNavigate>;
  onNavigate: (() => void) | null;
  paneThreadId: string | null;
  routeThreadId: string | undefined;
  store: ReturnType<typeof useStore>;
  queryClient: QueryClient;
  isCompact: boolean;
  pane: ReturnType<typeof useOptionalPaneContext>;
}

function assertMessageSeq(messageSeq: number): void {
  if (!Number.isSafeInteger(messageSeq) || messageSeq < 0) {
    throw new RangeError(
      `messageSeq must be a non-negative integer, got ${messageSeq}`,
    );
  }
}

function settingsTarget(
  pluginId: string,
  target: ExperimentalSettingsTarget | undefined,
): SettingsTarget {
  if (target === undefined) return { pluginId };
  if (!isSettingsSectionId(target.section)) {
    throw new RangeError(
      `Unknown settings section "${String(target.section)}"`,
    );
  }
  return { section: target.section };
}

export function openThreadForPlugin({
  store,
  isCompact,
  split,
  ...args
}: Omit<OpenThreadArgs, "split"> & {
  store: ReturnType<typeof useStore>;
  isCompact: boolean;
  split: boolean;
}): void {
  store.set(getThreadConversationCollapsedAtom(args.threadId), false);
  const acceptsThread = activeTabAcceptsContent(store, {
    kind: "thread",
    projectId: args.projectId,
    threadId: args.threadId,
  });
  openThread({
    ...args,
    ...(split && acceptsThread
      ? { split: { zone: "right", store, isCompact } }
      : {}),
  });
}

function createBbNavigate(
  pluginId: string,
  host: () => ResolvedAppNavigationHostCapabilities,
  latest: () => BbNavigateDeps,
): BbNavigate & {
  openThreadPanel: ReturnType<typeof createRetiredOpenPanel>;
} {
  return {
    toThread(threadId, options) {
      const {
        isCompact,
        navigateRoute,
        onNavigate,
        pane,
        paneThreadId,
        queryClient,
        routeThreadId,
        store,
      } = latest();
      const messageSeq = options?.messageSeq;
      if (messageSeq !== undefined) assertMessageSeq(messageSeq);
      const revealInPlace =
        messageSeq !== undefined &&
        (routeThreadId === threadId || paneThreadId === threadId);
      onNavigate?.();
      const replace = revealInPlace || options?.experimental_replace === true;
      const open = (projectId: string) => {
        if (options?.experimental_tab === true && !isCompact) {
          store.set(getThreadConversationCollapsedAtom(threadId), false);
          openThreadInTab(store, navigateRoute, { projectId, threadId });
          return;
        }
        const layout = store.get(splitLayoutAtom);
        const shownInPane =
          layout !== null &&
          findPaneByThread(layout.root, projectId, threadId) !== null;
        const inPane = options?.experimental_inPane === true && pane !== null;
        if (inPane && !shownInPane && messageSeq === undefined) {
          store.set(getThreadConversationCollapsedAtom(threadId), false);
          pane.navigateInPane({ projectId, threadId });
          return;
        }
        openThreadForPlugin({
          store,
          navigate: navigateRoute,
          projectId,
          threadId,
          isCompact,
          split: (options?.split ?? false) || (inPane && shownInPane),
          ...(messageSeq === undefined ? {} : { messageSeq }),
          ...(replace ? { replace: true } : {}),
        });
      };
      const cached = lookupCachedThread(queryClient, threadId);
      if (cached !== null) {
        open(cached.projectId);
        return;
      }
      void queryClient
        .ensureQueryData(
          threadDetailBootstrapQueryOptions(queryClient, threadId, {
            timelinePrefetch: !isCompact,
          }),
        )
        .then((thread) => open(thread.projectId))
        .catch(() =>
          navigateRoute(
            getThreadLocationPath({
              threadId,
              ...(messageSeq === undefined ? {} : { messageSeq }),
            }),
            replace ? { replace: true } : undefined,
          ),
        );
    },
    toProject(projectId) {
      const { navigate, onNavigate } = latest();
      onNavigate?.();
      void navigate(getProjectComposeRoutePath(projectId));
    },
    toPluginPanel(path, options) {
      const { navigate, onNavigate } = latest();
      const route = getPluginPanelRoutePath({
        pluginId,
        path,
        ...(options?.subPath !== undefined ? { subPath: options.subPath } : {}),
      });
      onNavigate?.();
      void navigate(
        {
          pathname: route,
          search: new URLSearchParams(options?.experimental_search).toString(),
        },
        options?.replace ? { replace: true } : undefined,
      );
    },
    toCompose(options) {
      const { isCompact, navigate, onNavigate, store } = latest();
      onNavigate?.();
      if (options?.experimental_tab === true && !isCompact) {
        openComposeTab(store, navigate, options.projectId ?? null);
        return;
      }
      openNewThread({
        navigate,
        store,
        isCompact,
        ...(options?.projectId !== undefined
          ? { projectId: options.projectId }
          : {}),
        ...(options?.initialPrompt !== undefined
          ? {
              initialPrompt: initialPromptSeedFromComposer(
                options.initialPrompt,
                pluginId,
              ),
            }
          : {}),
        ...(options?.focusPrompt === true ? { focusPrompt: true } : {}),
        ...(options?.placement !== undefined
          ? { placement: options.placement }
          : {}),
        ...(options?.environmentId !== undefined
          ? { environmentId: options.environmentId }
          : {}),
        ...(options?.hostId !== undefined ? { hostId: options.hostId } : {}),
        ...(options?.split === true ? { split: true } : {}),
        ...(options?.initialPrompt !== undefined &&
        options.experimental_replacePrompt === true
          ? { replaceInitialPrompt: true }
          : {}),
      });
    },
    openThreadPanel: createRetiredOpenPanel(
      createPluginPanelController(pluginId, () => host().panel),
    ),
    openUrl: (url) => host().openUrl({ url }),
    experimental_openFilePreview(options) {
      const normalized = normalizeExperimentalFilePreviewOptions(options);
      if (normalized === null) return false;
      return host().openFilePreview(
        normalized.opener === null
          ? normalized.options
          : {
              ...normalized.options,
              viewer: { pluginId, openerId: normalized.opener },
            },
      );
    },
    experimental_openFileExternally(options) {
      const normalized = normalizeExperimentalFileOpenOptions(options);
      return normalized !== null && host().openFileExternally(normalized);
    },
    experimental_toPluginManagement(targetPluginId) {
      const { navigate, onNavigate } = latest();
      openPluginManagement(navigate, targetPluginId, onNavigate);
    },
    experimental_toSettings(target) {
      const { navigate, onNavigate } = latest();
      onNavigate?.();
      void navigate(getSettingsTargetPath(settingsTarget(pluginId, target)));
    },
    experimental_threadHref(threadId, options) {
      const messageSeq = options?.messageSeq;
      if (messageSeq !== undefined) assertMessageSeq(messageSeq);
      const cached = lookupCachedThread(latest().queryClient, threadId);
      return getThreadLocationPath({
        threadId,
        ...(cached === null ? {} : { projectId: cached.projectId }),
        ...(messageSeq === undefined ? {} : { messageSeq }),
      });
    },
    experimental_settingsHref(target) {
      return getSettingsTargetPath(settingsTarget(pluginId, target));
    },
    async experimental_openTerminal({ terminalId }) {
      const session = await sdk.terminals
        .get({ terminalId })
        .catch((error: unknown) => {
          if (error instanceof BbHttpError && error.status === 404) return null;
          throw error;
        });
      return session !== null && host().openTerminal(session);
    },
  };
}

export function usePluginActionContextBinder(): BindPluginActionContext {
  const deps: BbNavigateDeps = {
    navigate: useNavigate(),
    navigateRoute: useImmediateRouteNavigate(),
    onNavigate: useContext(RouteNavigationCallbackContext),
    paneThreadId: useTimelinePaneThreadId(),
    routeThreadId: useRouteState().threadId,
    store: useStore(),
    queryClient: useQueryClient(),
    isCompact: useIsCompactViewport(),
    pane: useOptionalPaneContext(),
  };
  const latest = useRef(deps);
  useLayoutEffect(() => {
    latest.current = deps;
  });
  const [bind] = useState(() => {
    const bindContext: BindPluginActionContext = (pluginId, host) =>
      withRetiredPanelAlias({
        sdk: getPluginBoundSdk(sdk, pluginId, latest.current.queryClient),
        navigate: createBbNavigate(pluginId, host, () => latest.current),
        panel: createPluginPanelController(pluginId, () => host().panel),
        composer: getActiveComposerHandle(pluginId),
        threadRequests: bindThreadRequests(() => latest.current.store),
      });
    return bindContext;
  });
  return bind;
}

export function useBbNavigate(): BbNavigate {
  const pluginId = usePluginId();
  const appNavigation = useAppNavigationHost();
  const bind = usePluginActionContextBinder();
  return useMemo(
    () => bind(pluginId, () => appNavigation).navigate,
    [appNavigation, bind, pluginId],
  );
}
