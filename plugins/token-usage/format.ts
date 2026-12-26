import type { Amounts } from "./contract.js";

const wholeDollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export const TOKEN_TYPES: readonly { key: keyof Amounts; label: string }[] = [
  { key: "cacheRead", label: "Cache reads" },
  { key: "cacheWrite5m", label: "Cache writes, 5 minutes" },
  { key: "cacheWrite1h", label: "Cache writes, 1 hour" },
  { key: "output", label: "Output" },
  { key: "input", label: "Uncached input" },
];

export function formatCost(cost: number): string {
  if (cost > 0 && cost < 0.01) return "<$0.01";
  return (cost >= 1000 ? wholeDollars : dollars).format(cost);
}

export function formatTokens(tokens: number): string {
  return compact.format(tokens);
}

export function formatShare(part: number, whole: number): string {
  if (whole <= 0) return "";
  const percent = (part / whole) * 100;
  return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`;
}
