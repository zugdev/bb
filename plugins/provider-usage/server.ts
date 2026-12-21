import {
  definePlugin,
  defineService,
  remote,
  type Context,
  type Providers,
  type ServiceClient,
} from "@get-bb/plugin-sdk/next";
import {
  normalizeUsageMeasurement,
  selectUsageResources,
} from "./usage-normalization.js";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  usageSnapshotSchema,
  type ProviderUsage,
  type UsageMachine,
  type UsageProvider,
  type UsageSnapshot,
} from "./usage-schema.js";

import {
  type UsageResourceList,
  type UsageMeasurement,
  usageSource,
  type UsageResource as Resource,
} from "./usage-source-contract.js";
import {
  notificationOutputSchema,
  usageWindowReset,
  type UsageReading,
} from "./usage-resets.js";

interface SourceResult {
  pluginId: string;
  label: string | null;
  resources: UsageResourceList["resources"];
  error: string | null;
}

const TINT_COLOR_PATTERN =
  /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\([-+.%\w\s,/]*\)|[a-z]{3,20})$/iu;

export const providerUsageRpcContract = defineRpcContract({
  getUsage: {
    input: z.strictObject({
      force: z.boolean(),
      machineIds: z.nullable(z.array(z.string().check(z.minLength(1)))),
      providerIds: z.array(z.string().check(z.minLength(1))),
      maxAgeMs: z.number().check(z.int(), z.nonnegative()),
    }),
    output: usageSnapshotSchema,
  },
});

export type UsageRequest = z.infer<
  typeof providerUsageRpcContract.getUsage.input
>;
function normalizedTint(
  tint: { light: string; dark: string } | undefined,
): { light: string; dark: string } | null {
  if (
    tint === undefined ||
    !TINT_COLOR_PATTERN.test(tint.light.trim()) ||
    !TINT_COLOR_PATTERN.test(tint.dark.trim())
  ) {
    return null;
  }
  return { light: tint.light.trim(), dark: tint.dark.trim() };
}

function normalizedUsage(
  usage: Resource["usage"] | undefined,
): ProviderUsage | null {
  if (usage === undefined) return null;
  switch (usage.status) {
    case "ok":
      return {
        status: "ok",
        accountEmail: usage.accountEmail || null,
        planLabel: usage.planLabel || null,
        windows: usage.windows.map((window) => ({
          label: window.label,
          usedPercent: window.usedPercent,
          resetsAt: window.resetsAt || null,
          cost: window.cost ?? null,
        })),
      };
    case "not_installed":
      return { status: "not_installed" };
    case "unauthenticated":
      return { status: "unauthenticated" };
    case "expired":
      return { status: "expired" };
    case "error":
      return {
        status: "error",
        message: usage.message || "Usage could not be collected.",
      };
  }
}

type Provider = NonNullable<
  Awaited<ReturnType<Providers["catalog"]>>[number]["info"]
>;
type ProviderMetadata = Pick<
  Provider,
  "id" | "displayName" | "logoUrl" | "icon" | "strings"
>;

function normalizedProvider(
  provider: ProviderMetadata,
  usage: Resource["usage"] | undefined,
): UsageProvider {
  return {
    id: provider.id,
    providerId: provider.id,
    accountLabel: null,
    displayName: provider.displayName,
    logoUrl: provider.logoUrl,
    icon: provider.icon ?? null,
    strings: { iconTint: normalizedTint(provider.strings?.iconTint) },
    signInHint:
      provider.strings?.signInHint ??
      "Sign in to " + provider.displayName + ", then reload usage.",
    expiredHint:
      provider.strings?.expiredHint ??
      "Your " +
        provider.displayName +
        " session expired. Sign in again, then reload usage.",
    usage: normalizedUsage(usage),
  };
}

function resourceProvider(
  resource: UsageResourceList["resources"][number],
  measurement: UsageMeasurement | undefined,
  pluginId: string,
  providers: ProviderMetadata[],
): UsageProvider {
  const metadata = providers.find(
    (provider) => provider.id === resource.providerId,
  );
  return {
    ...normalizedProvider(
      metadata ?? {
        id: resource.providerId,
        displayName: resource.providerId,
        logoUrl: null,
      },
      measurement?.usage,
    ),
    ...(resource.scope.kind === "shared"
      ? {
          signInHint:
            "Sign in to this account in the source plugin’s settings, then reload usage.",
          expiredHint:
            "This account’s session expired. Sign in again in the source plugin’s settings, then reload usage.",
        }
      : {}),
    id: `${pluginId}:${resource.id}`,
    accountLabel:
      resource.scope.kind === "shared"
        ? (measurement?.usage.accountEmail ?? resource.label)
        : null,
  };
}

const provides = {
  usage: defineService("bb--provider-usage:usage", {
    getUsage: remote({
      ...providerUsageRpcContract.getUsage,
      method: "getUsage",
    }),
  }),
};
const inject = [
  "providers",
  "hosts",
  "system",
  "settings",
  "background",
  "storage",
  "logger",
  "legacy",
] as const;
export default definePlugin({ inject, provides, apply: providerUsagePlugin });

function providerUsagePlugin(
  ctx: Context<typeof inject, typeof provides>,
): void {
  const settings = ctx.settings.define({
    resetNotifications: {
      type: "boolean",
      label: "Notify when a usage limit resets",
      description:
        "Send a notification through Push notifications when a usage window that reached 90% resets.",
      default: true,
    },
    sidebarWeeklyUsage: {
      type: "boolean",
      label: "Show 7 day usage in the sidebar footer",
      description:
        "Replace the usage icon with the Claude, Codex and Antigravity Gemini 7 day limits, such as 42% over Mon for the reset day. Providers that aren't signed in are left out.",
      default: false,
    },
  });
  const inventories = new Map<string, SourceResult>();
  const measurements = new Map<
    string,
    { value: UsageMeasurement; loadedAt: number }
  >();
  const failures = new Map<string, string>();
  const pending = new Map<
    string,
    { force: boolean; promise: Promise<UsageMeasurement> }
  >();
  const keyOf = (pluginId: string, resourceId: string) =>
    JSON.stringify([pluginId, resourceId]);
  const fetchResource = async (
    source: ServiceClient<typeof usageSource> & { pluginId: string },
    resourceId: string,
    force: boolean,
  ): Promise<UsageMeasurement> => {
    const { pluginId } = source;
    const key = keyOf(pluginId, resourceId);
    const running = pending.get(key);
    if (running) {
      if (!force || running.force) return running.promise;
      await running.promise.catch(() => undefined);
      return fetchResource(source, resourceId, force);
    }
    const promise = source
      .getResource(
        { resourceId, refresh: force },
        { signal: AbortSignal.timeout(45_000) },
      )
      .then((raw) => {
        const value = normalizeUsageMeasurement(raw);
        if (value.usage.status === "error") {
          failures.set(
            key,
            value.usage.message || "Usage could not be refreshed.",
          );
          return value;
        }
        measurements.set(key, { value, loadedAt: Date.now() });
        failures.delete(key);
        return value;
      })
      .finally(() => pending.delete(key));
    pending.set(key, { force, promise });
    return promise;
  };
  const readUsage = async (
    request: UsageRequest,
    signal: AbortSignal,
  ): Promise<UsageSnapshot> => {
    const [hosts, sources, catalog, config] = await Promise.all([
      ctx.hosts
        .list({ signal })
        .then((hosts) => hosts.filter((host) => host.type !== "ephemeral")),
      ctx.discover(usageSource, { by: "listResources", signal }),
      ctx.providers.catalog().catch(() => []),
      ctx.system.config({ signal }).catch(() => null),
    ]);
    const providers: ProviderMetadata[] = catalog.map(
      (entry) =>
        entry.info ?? {
          id: entry.id,
          displayName: entry.displayName,
          logoUrl: entry.logoUrl,
        },
    );
    hosts.sort(
      (a, b) =>
        Number(b.id === config?.primaryHostId) -
        Number(a.id === config?.primaryHostId),
    );
    const byId = new Map(sources.map((source) => [source.pluginId, source]));
    for (const id of inventories.keys())
      if (!byId.has(id)) inventories.delete(id);
    for (let offset = 0; offset < sources.length; offset += 3) {
      await Promise.all(
        sources.slice(offset, offset + 3).map(async (source) => {
          try {
            const inventory = await source.listResources(
              {},
              {
                signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
              },
            );
            inventories.set(source.pluginId, {
              pluginId: source.pluginId,
              label: inventory.label ?? null,
              resources: inventory.resources,
              error: null,
            });
          } catch {
            signal.throwIfAborted();
            const previous = inventories.get(source.pluginId);
            inventories.set(source.pluginId, {
              pluginId: source.pluginId,
              label: previous?.label ?? null,
              resources: previous?.resources ?? [],
              error: "Usage resources could not be listed.",
            });
          }
        }),
      );
    }
    const keys = new Set(
      [...inventories.values()].flatMap((source) =>
        source.resources.map((resource) => keyOf(source.pluginId, resource.id)),
      ),
    );
    for (const key of [...measurements.keys(), ...failures.keys()])
      if (!keys.has(key)) {
        measurements.delete(key);
        failures.delete(key);
      }
    const selected = [...inventories.values()].flatMap((inventory) => {
      const source = byId.get(inventory.pluginId);
      if (!source) return [];
      return inventory.resources
        .filter((resource) => {
          const machineId =
            resource.scope.kind === "shared"
              ? `source:${source.pluginId}`
              : resource.scope.hostId;
          return (
            request.providerIds.includes(resource.providerId) &&
            (request.machineIds === null ||
              request.machineIds.includes(machineId)) &&
            (resource.scope.kind === "shared" ||
              hosts.some(
                (host) =>
                  resource.scope.kind === "host" &&
                  host.id === resource.scope.hostId &&
                  host.status === "connected",
              ))
          );
        })
        .map((resource) => ({ source, resource }));
    });
    for (let offset = 0; offset < selected.length; offset += 3) {
      await Promise.all(
        selected.slice(offset, offset + 3).map(async ({ source, resource }) => {
          const key = keyOf(source.pluginId, resource.id);
          signal.throwIfAborted();
          const cached = measurements.get(key);
          if (
            !request.force &&
            cached &&
            Date.now() - cached.loadedAt < request.maxAgeMs
          )
            return;
          try {
            await fetchResource(source, resource.id, request.force);
          } catch {
            failures.set(key, "Usage could not be refreshed.");
          }
        }),
      );
    }
    const machines: UsageMachine[] = hosts.map((host) => ({
      id: host.id,
      displayName: host.name,
      status: host.status,
      providers: [],
      error: null,
    }));
    const candidates: Array<{
      source: SourceResult;
      resource: UsageResourceList["resources"][number];
      machineId: string;
    }> = [];
    for (const source of inventories.values()) {
      const hasShared =
        source.label !== null ||
        source.resources.some((resource) => resource.scope.kind === "shared");
      if (hasShared || (source.error !== null && source.resources.length === 0))
        machines.push({
          id: `source:${source.pluginId}`,
          displayName:
            source.label ??
            byId.get(source.pluginId)?.displayName ??
            source.pluginId,
          status: "connected",
          providers: [],
          error: source.error,
        });
      for (const resource of source.resources) {
        const machineId =
          resource.scope.kind === "shared"
            ? `source:${source.pluginId}`
            : resource.scope.hostId;
        candidates.push({ source, resource, machineId });
      }
    }
    for (const machine of machines) {
      const visible = selectUsageResources(
        candidates.filter((candidate) => candidate.machineId === machine.id),
        ({ source, resource }) => ({
          ...resource,
          accountKey: measurements.has(keyOf(source.pluginId, resource.id))
            ? measurements.get(keyOf(source.pluginId, resource.id))!.value
                .accountKey
            : resource.accountKey,
        }),
      );
      for (const { source, resource } of visible) {
        const key = keyOf(source.pluginId, resource.id);
        const cached = measurements.get(key);
        const provider = resourceProvider(
          resource,
          cached?.value,
          source.pluginId,
          providers,
        );
        const error = failures.get(key) ?? source.error;
        if (error !== null) {
          if (provider.usage === null)
            provider.usage = { status: "error", message: error };
          else provider.refreshError = error;
        }
        machine.providers.push(provider);
      }
    }
    const providerOrder = new Map(
      providers.map((provider, index) => [provider.id, index]),
    );
    for (const machine of machines)
      machine.providers.sort(
        (a, b) =>
          (providerOrder.get(a.providerId) ?? Number.MAX_SAFE_INTEGER) -
          (providerOrder.get(b.providerId) ?? Number.MAX_SAFE_INTEGER),
      );
    return { machines };
  };
  ctx.provide("usage", {
    getUsage: (request, call) => readUsage(request, call.signal),
  });
  const markDirty = () => {
    for (const value of measurements.values()) value.loadedAt = 0;
  };
  ctx.on("thread/idle", markDirty);
  ctx.on("thread/failed", markDirty);
  ctx.background.schedule(
    "usage-reset-notifications",
    "*/5 * * * *",
    async ({ signal }) => {
      if (!(await settings.get()).resetNotifications) return;
      const providers = await ctx.providers.list({ capability: "usage" });
      await readUsage(
        {
          force: false,
          machineIds: null,
          providerIds: providers.map((provider) => provider.id),
          maxAgeMs: 240_000,
        },
        signal,
      );
      const previous =
        (await ctx.storage.kv.get<Record<string, UsageReading>>(
          "reset-readings",
        )) ?? {};
      const current: Record<string, UsageReading> = {};
      const now = Date.now();
      for (const source of inventories.values())
        for (const resource of source.resources) {
          const resourceKey = keyOf(source.pluginId, resource.id);
          const measurement = measurements.get(resourceKey)?.value;
          if (measurement?.usage.status !== "ok") continue;
          const account = measurement.usage.accountEmail ?? resource.label;
          const providerName =
            providers.find((provider) => provider.id === resource.providerId)
              ?.displayName ?? resource.providerId;
          for (const window of measurement.usage.windows) {
            const windowKey = JSON.stringify([
              measurement.accountKey ?? resourceKey,
              resource.providerId,
              window.kind,
              window.label,
            ]);
            if (windowKey in current) continue;
            const reading = {
              usedPercent: window.usedPercent,
              resetsAt: window.resetsAt,
            };
            current[windowKey] = reading;
            if (!usageWindowReset(previous[windowKey], reading, now)) continue;
            await ctx.legacy.sdk.plugins
              .callRpc({
                pluginId: "push-notifications",
                method: "notifications.send",
                input: {
                  title: `${providerName}: ${window.label} reset`,
                  body:
                    resource.scope.kind === "host"
                      ? `${account} on ${resource.scope.hostName}`
                      : account,
                },
                outputSchema: notificationOutputSchema,
                signal: AbortSignal.timeout(30_000),
              })
              .catch((error: unknown) =>
                ctx.logger.warn(
                  `Usage reset notification failed: ${error instanceof Error ? error.message : String(error)}`,
                ),
              );
          }
        }
      await ctx.storage.kv.set("reset-readings", { ...previous, ...current });
    },
  );
}
