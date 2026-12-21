import { experimental_ProviderIcon as ProviderIcon } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import type { UsageMachine, UsageProvider } from "./usage-schema.js";

const READOUT_WINDOW_LABELS: Readonly<Record<string, string>> = {
  "claude-code": "Weekly limit",
  codex: "Weekly limit",
  "acp-antigravity": "Gemini Models: Weekly Limit",
};

export const READOUT_PROVIDER_IDS = Object.keys(READOUT_WINDOW_LABELS);

export interface WeeklyReading {
  provider: UsageProvider;
  usedPercent: number;
  resetsAt: string | null;
}

export function weeklyReadings(machine: UsageMachine | null): WeeklyReading[] {
  return READOUT_PROVIDER_IDS.flatMap((providerId) => {
    for (const provider of machine?.providers ?? []) {
      if (provider.providerId !== providerId) continue;
      if (provider.usage?.status !== "ok") continue;
      const window = provider.usage.windows.find(
        (candidate) => candidate.label === READOUT_WINDOW_LABELS[providerId],
      );
      if (window !== undefined)
        return [
          {
            provider,
            usedPercent: window.usedPercent,
            resetsAt: window.resetsAt,
          },
        ];
    }
    return [];
  });
}

export function resetWeekday(resetsAt: string): string {
  return new Date(resetsAt).toLocaleDateString(undefined, { weekday: "short" });
}

function readingToneClass(usedPercent: number): string | null {
  if (usedPercent >= 95) return "text-destructive";
  if (usedPercent >= 80) return "text-warning";
  return null;
}

export function UsageReadout({ readings }: { readings: WeeklyReading[] }) {
  if (readings.length === 0)
    return (
      <Icon name="ChartColumn" className="size-4 shrink-0" aria-hidden="true" />
    );
  return (
    <span
      data-provider-usage-readout=""
      className="flex items-center gap-1.5 text-2xs tabular-nums"
    >
      {readings.map(({ provider, usedPercent, resetsAt }) => (
        <span
          key={provider.providerId}
          className={cn(
            "flex items-center gap-0.5",
            readingToneClass(usedPercent),
          )}
        >
          <ProviderIcon
            providerKind="agent"
            provider={{ ...provider, id: provider.providerId }}
            fallback="Bot"
            className="size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span className="flex flex-col items-start leading-none">
            <span>{Math.round(usedPercent)}%</span>
            {resetsAt === null ? null : (
              <span className="text-muted-foreground">
                {resetWeekday(resetsAt)}
              </span>
            )}
          </span>
        </span>
      ))}
    </span>
  );
}
