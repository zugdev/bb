export type SampleKind = "boot" | "graph" | "cold_start" | "request" | "action";

export interface Sample {
  kind: SampleKind;
  metric: string;
  ms: number;
}

export interface MetricStats {
  metric: string;
  kind: SampleKind;
  count: number;
  p50: number;
  p95: number;
  max: number;
}

export interface Breach {
  metric: string;
  reason: string;
  limitMs: number;
  current: MetricStats;
  baseline: MetricStats | null;
}

export interface FirstSeen {
  branch: string;
  head: string;
  worktree: string;
  firstAt: number;
  count: number;
  worstMs: number;
}

export const MIN_SAMPLES = 5;
const REGRESSION_FACTOR = 1.5;

export function metricName(kind: SampleKind, method: string | null, route: string | null): string {
  if (kind === "boot") return "boot";
  if (kind === "graph") return "graph evaluation";
  if (kind === "cold_start") return "boot + graph evaluation";
  if (kind === "action") return `action ${route}`;
  return `${method} ${route}`;
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}

export function summarize(samples: readonly Sample[]): MetricStats[] {
  const groups = new Map<string, { kind: SampleKind; values: number[] }>();
  for (const sample of samples) {
    const group = groups.get(sample.metric) ?? { kind: sample.kind, values: [] };
    group.values.push(sample.ms);
    groups.set(sample.metric, group);
  }
  return [...groups].map(([metric, { kind, values }]) => {
    const sorted = values.sort((a, b) => a - b);
    return {
      metric,
      kind,
      count: sorted.length,
      p50: percentile(sorted, 0.5),
      p95: percentile(sorted, 0.95),
      max: sorted[sorted.length - 1]!,
    };
  });
}

function absoluteLimit(stats: MetricStats): { limitMs: number; minCount: number; label: string } | null {
  if (stats.kind === "cold_start") return { limitMs: 20_000, minCount: 1, label: "boot + graph evaluation" };
  if (stats.kind === "action" || stats.metric.startsWith("POST "))
    return { limitMs: 500, minCount: MIN_SAMPLES, label: "POST/server action p95" };
  if (stats.metric.startsWith("GET ") && !stats.metric.startsWith("GET /api"))
    return { limitMs: 1_500, minCount: MIN_SAMPLES, label: "page GET p95" };
  return null;
}

export function findBreaches(current: readonly MetricStats[], baseline: readonly MetricStats[]): Breach[] {
  const baselineByMetric = new Map(baseline.map((stats) => [stats.metric, stats]));
  const breaches: Breach[] = [];
  for (const stats of current) {
    const base = baselineByMetric.get(stats.metric) ?? null;
    const limit = absoluteLimit(stats);
    if (limit !== null && stats.count >= limit.minCount && stats.p95 > limit.limitMs)
      breaches.push({
        metric: stats.metric,
        reason: `${limit.label} ${fmt(stats.p95)} > ${fmt(limit.limitMs)}`,
        limitMs: limit.limitMs,
        current: stats,
        baseline: base,
      });
    if (
      base !== null &&
      stats.count >= MIN_SAMPLES &&
      base.count >= MIN_SAMPLES &&
      stats.p50 > base.p50 * REGRESSION_FACTOR
    )
      breaches.push({
        metric: stats.metric,
        reason: `p50 ${fmt(stats.p50)} is ${Math.round((stats.p50 / base.p50 - 1) * 100)}% above the 7 day baseline ${fmt(base.p50)}`,
        limitMs: base.p50 * REGRESSION_FACTOR,
        current: stats,
        baseline: base,
      });
  }
  return breaches;
}

export function fmt(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

function statsCells(stats: MetricStats | null | undefined): string {
  return stats ? `${stats.count} | ${fmt(stats.p50)} | ${fmt(stats.p95)} | ${fmt(stats.max)}` : "0 | | |";
}

function table(
  current: readonly MetricStats[],
  baseline: readonly MetricStats[],
  kinds: readonly SampleKind[],
  limit: number,
): string[] {
  const currentByMetric = new Map(current.map((stats) => [stats.metric, stats]));
  const baselineByMetric = new Map(baseline.map((stats) => [stats.metric, stats]));
  const slowest = (metric: string) => currentByMetric.get(metric)?.p95 ?? baselineByMetric.get(metric)?.p95 ?? 0;
  const metrics = [...new Set([...current, ...baseline].filter((stats) => kinds.includes(stats.kind)).map((stats) => stats.metric))]
    .sort((a, b) => slowest(b) - slowest(a))
    .slice(0, limit);
  if (metrics.length === 0) return ["No samples in the last 8 days."];
  return [
    "| Metric | 24h n | p50 | p95 | max | 7d n | p50 | p95 | max |",
    "|---|---|---|---|---|---|---|---|---|",
    ...metrics.map(
      (metric) => `| \`${metric}\` | ${statsCells(currentByMetric.get(metric))} | ${statsCells(baselineByMetric.get(metric))} |`,
    ),
  ];
}

export function shortDate(ms: number): string {
  return new Date(ms).toLocaleString("sv-SE").slice(0, 16);
}

export function firstSeenLines(firstSeen: readonly FirstSeen[]): string[] {
  return firstSeen.map(
    (seen) =>
      `   - \`${seen.branch}\` at \`${seen.head}\` (${seen.worktree}), first ${shortDate(seen.firstAt)}, ${seen.count} samples over the limit, worst ${fmt(seen.worstMs)}`,
  );
}

export function renderReport(input: {
  date: string;
  current: readonly MetricStats[];
  baseline: readonly MetricStats[];
  breaches: readonly { breach: Breach; firstSeen: readonly FirstSeen[] }[];
  hmrUpdates: number;
}): string {
  const lines = [`# haven dev perf ${input.date}`, ""];
  lines.push(
    input.breaches.length === 0
      ? "No breaches in the last 24h against the thresholds or the trailing 7 day baseline."
      : `${input.breaches.length} breaches in the last 24h:`,
    "",
  );
  input.breaches.forEach(({ breach, firstSeen }, index) => {
    lines.push(`${index + 1}. \`${breach.metric}\`: ${breach.reason}`, ...firstSeenLines(firstSeen));
  });
  if (input.breaches.length > 0) lines.push("");
  lines.push("## Startup", "", ...table(input.current, input.baseline, ["boot", "graph", "cold_start"], 10), "");
  lines.push(`HMR updates in the last 24h: ${input.hmrUpdates}. The dev server logs no HMR timings, so only the count is tracked.`, "");
  lines.push(
    "## Slowest routes and server actions by p95",
    "",
    ...table(input.current, input.baseline, ["request", "action"], 15),
    "",
  );
  return lines.join("\n");
}
