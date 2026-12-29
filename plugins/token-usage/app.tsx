import { useState, type ReactNode } from "react";
import {
  definePluginApp,
  experimental_useRpcQuery,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  tokenUsageRpcContract,
  type Amounts,
  type Period,
  type ProjectSpend,
  type ThreadSpend,
  type UsageReport,
} from "./contract.js";
import {
  formatCost,
  formatShare,
  formatTokens,
  TOKEN_TYPES,
} from "./format.js";

const PRESETS = [
  { days: 1, label: "Today" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: null, label: "All" },
] as const;

const SERIES_COLORS = [
  "bg-[#257de0] dark:bg-[#338ced]",
  "bg-[#f47230] dark:bg-[#e76624]",
  "bg-[#00b894] dark:bg-[#00a888]",
  "bg-[#f2a600] dark:bg-[#d28e05]",
  "bg-[#ee7fac] dark:bg-[#e24d8b]",
  "bg-[#008a17] dark:bg-[#0aac23]",
  "bg-[#6a4ce2] dark:bg-[#9887ef]",
];
const FILTER_BUTTON =
  "rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-state-hover aria-pressed:bg-state-active aria-pressed:text-foreground";
const DATE_INPUT =
  "h-7 rounded-md border border-input bg-transparent px-2 text-sm text-foreground";
const OTHER_COLOR = "bg-muted-foreground/50";
const COLLAPSED_ROWS = 8;
const COLLAPSED_THREADS = 20;
const SECTION_TITLE =
  "text-xs font-medium uppercase tracking-wide text-muted-foreground";

const shortDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const parseDay = (day: string) => new Date(`${day}T00:00:00Z`);
const formatDay = (day: string) => shortDate.format(parseDay(day));

function seriesColor(slot: number | null): string {
  return (slot === null ? undefined : SERIES_COLORS[slot]) ?? OTHER_COLOR;
}

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (
    const day = parseDay(from);
    day <= parseDay(to);
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    days.push(day.toISOString().slice(0, 10));
  }
  return days;
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border px-3 py-2.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="truncate text-lg font-semibold">{value}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </div>
  );
}

interface Segment {
  key: string;
  name: string;
  slot: number | null;
  cost: number;
}

function daySegments(
  report: UsageReport,
  projects: ReadonlyMap<string, ProjectSpend>,
  day: string | null,
): Segment[] {
  const segments = new Map<string, Segment>();
  for (const entry of report.days) {
    if (day !== null && entry.day !== day) continue;
    const project = projects.get(entry.projectId);
    const slot = project?.colorSlot ?? null;
    const key = slot === null ? "other" : entry.projectId;
    const segment = segments.get(key) ?? {
      key,
      name: slot === null ? "Other" : (project?.name ?? "Other"),
      slot,
      cost: 0,
    };
    segment.cost += entry.cost;
    segments.set(key, segment);
  }
  return [...segments.values()].sort(
    (a, b) =>
      (a.slot ?? SERIES_COLORS.length) - (b.slot ?? SERIES_COLORS.length),
  );
}

const segmentsTotal = (segments: readonly Segment[]) =>
  segments.reduce((sum, segment) => sum + segment.cost, 0);

function DailyCost({ report }: { report: UsageReport }) {
  const [activeDay, setActiveDay] = useState<string | null>(null);
  const projects = new Map(
    report.projects.map((project) => [project.id, project]),
  );
  const days = daysBetween(report.from, report.to).map((day) => {
    const segments = daySegments(report, projects, day);
    return { day, segments, cost: segmentsTotal(segments) };
  });
  if (days.length < 2) return null;
  const max = Math.max(...days.map((day) => day.cost));
  const active = days.find((day) => day.day === activeDay);
  const legend = daySegments(report, projects, null);
  const activeCosts = new Map(
    active?.segments.map((segment) => [segment.key, segment.cost]),
  );
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className={SECTION_TITLE}>Cost per day</h2>
        <span className="text-xs tabular-nums text-muted-foreground">
          {active === undefined
            ? `Peak ${formatCost(max)}`
            : `${formatDay(active.day)}: ${formatCost(active.cost)}`}
        </span>
      </div>
      <div
        className="flex h-40 items-stretch border-b border-border"
        onMouseLeave={() => setActiveDay(null)}
      >
        {days.map(({ day, segments, cost }) => (
          <button
            key={day}
            type="button"
            aria-label={`${formatDay(day)}: ${formatCost(cost)}`}
            className={cn(
              "flex min-w-0 flex-1 flex-col-reverse gap-px px-px",
              activeDay !== null && activeDay !== day && "opacity-50",
            )}
            onMouseEnter={() => setActiveDay(day)}
            onFocus={() => setActiveDay(day)}
            onBlur={() => setActiveDay(null)}
            onClick={() => setActiveDay(day)}
          >
            {segments
              .filter((segment) => segment.cost > 0)
              .map((segment) => (
                <span
                  key={segment.key}
                  className={cn(
                    "mx-auto w-full max-w-6 shrink-0 last:rounded-t",
                    seriesColor(segment.slot),
                  )}
                  style={{ height: `${(segment.cost / max) * 96}%` }}
                />
              ))}
          </button>
        ))}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{formatDay(report.from)}</span>
        <span>{formatDay(report.to)}</span>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {legend.map((segment) => (
          <li key={segment.key} className="flex items-center gap-1.5">
            <span
              className={cn("size-2 rounded-sm", seriesColor(segment.slot))}
            />
            <span>{segment.name}</span>
            <span className="tabular-nums text-muted-foreground">
              {formatCost(
                active === undefined
                  ? segment.cost
                  : (activeCosts.get(segment.key) ?? 0),
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface BreakdownRow {
  key: string;
  label: string;
  cost: number;
  detail: string;
  color?: string;
  note?: string;
  onSelect?: () => void;
}

function BreakdownBar({
  row,
  total,
  max,
}: {
  row: BreakdownRow;
  total: number;
  max: number;
}) {
  return (
    <>
      <span className="flex items-baseline gap-2 text-sm">
        <span className="min-w-0 truncate">{row.label}</span>
        {row.note === undefined ? null : (
          <span className="shrink-0 text-xs text-muted-foreground">
            {row.note}
          </span>
        )}
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
          {row.detail}
        </span>
        <span className="w-16 shrink-0 text-right tabular-nums">
          {formatCost(row.cost)}
        </span>
        <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
          {formatShare(row.cost, total)}
        </span>
      </span>
      <span className="block h-1 rounded-full bg-muted">
        <span
          className={cn(
            "block h-1 rounded-full",
            row.color ?? "bg-foreground/60",
          )}
          style={{ width: `${max > 0 ? (row.cost / max) * 100 : 0}%` }}
        />
      </span>
    </>
  );
}

function ShowMore({
  hidden,
  expanded,
  onToggle,
}: {
  hidden: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  if (hidden <= 0) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="self-start text-muted-foreground"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {expanded ? "Show fewer" : `Show ${hidden} more`}
    </Button>
  );
}

function Breakdown({
  title,
  rows,
  total,
}: {
  title: string;
  rows: readonly BreakdownRow[];
  total: number;
}) {
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((row) => row.cost));
  const visible = expanded ? rows : rows.slice(0, COLLAPSED_ROWS);
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className={SECTION_TITLE}>{title}</h2>
      <ul className="flex flex-col gap-2">
        {visible.map((row) => (
          <li key={row.key}>
            {row.onSelect === undefined ? (
              <div className="flex flex-col gap-1">
                <BreakdownBar row={row} total={total} max={max} />
              </div>
            ) : (
              <button
                type="button"
                title={`Show only ${row.label}`}
                className="-mx-1.5 flex w-[calc(100%+0.75rem)] flex-col gap-1 rounded-md px-1.5 py-0.5 text-left hover:bg-state-hover"
                onClick={row.onSelect}
              >
                <BreakdownBar row={row} total={total} max={max} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <ShowMore
        hidden={rows.length - COLLAPSED_ROWS}
        expanded={expanded}
        onToggle={() => setExpanded(!expanded)}
      />
    </section>
  );
}

function tokenTypeRows(
  costs: Amounts,
  detail: (key: keyof Amounts) => string,
): BreakdownRow[] {
  return TOKEN_TYPES.map(({ key, label }) => ({
    key,
    label,
    cost: costs[key],
    detail: detail(key),
  })).sort((a, b) => b.cost - a.cost);
}

function modelRows(models: UsageReport["models"]): BreakdownRow[] {
  return models.map(({ model, cost, tokens, priced }) => ({
    key: model,
    label: model,
    cost,
    detail: formatTokens(tokens),
    note: priced ? undefined : "no known price",
  }));
}

function ThreadBreakdown({
  thread,
  period,
}: {
  thread: ThreadSpend;
  period: Period;
}) {
  const navigate = useBbNavigate();
  const { data, error } = experimental_useRpcQuery({
    contract: tokenUsageRpcContract,
    method: "usage.thread",
    input: { id: thread.id, period },
  });
  const { threadId } = thread;
  return (
    <div className="flex flex-col gap-4 border-l border-border py-2 pl-4">
      {threadId === null ? null : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => navigate.toThread(threadId)}
        >
          Open thread
        </Button>
      )}
      {data === undefined ? (
        <p className="text-sm text-muted-foreground">
          {error?.message ?? "Loading…"}
        </p>
      ) : (
        <div className="grid gap-5 @3xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-5">
            <Breakdown
              title="Models"
              rows={modelRows(data.models)}
              total={thread.cost}
            />
            <Breakdown
              title="Token types"
              rows={tokenTypeRows(data.costs, () => "")}
              total={thread.cost}
            />
          </div>
          <Breakdown
            title="Subagents"
            total={thread.cost}
            rows={data.agents.map(
              ({ id, type, description, cost, tokens }) => ({
                key: id,
                label: description ?? type,
                note: description === null ? undefined : type,
                cost,
                detail: formatTokens(tokens),
              }),
            )}
          />
        </div>
      )}
    </div>
  );
}

function Threads({ report, period }: { report: UsageReport; period: Period }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  if (report.threads.length === 0) return null;
  const visible = expanded
    ? report.threads
    : report.threads.slice(0, COLLAPSED_THREADS);
  return (
    <section className="flex flex-col gap-1">
      <h2 className={SECTION_TITLE}>Threads</h2>
      <ul className="flex flex-col">
        {visible.map((thread) => {
          const open = openId === thread.id;
          return (
            <li
              key={thread.id}
              className="border-b border-border last:border-b-0"
            >
              <button
                type="button"
                aria-expanded={open}
                className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-2 text-left hover:bg-state-hover"
                onClick={() => setOpenId(open ? null : thread.id)}
              >
                <Icon
                  name={open ? "ChevronDown" : "ChevronRight"}
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{thread.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {thread.projectName}
                    {thread.threadId === null ? " · outside bb" : ""} ·{" "}
                    {new Date(thread.lastAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                    })}
                    {thread.subagentCost > 0
                      ? ` · ${formatShare(thread.subagentCost, thread.cost)} subagents`
                      : ""}
                  </span>
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {formatTokens(thread.tokens)}
                </span>
                <span className="w-16 shrink-0 text-right text-sm tabular-nums">
                  {formatCost(thread.cost)}
                </span>
                <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {formatShare(thread.cost, report.total.cost)}
                </span>
              </button>
              {open ? (
                <ThreadBreakdown thread={thread} period={period} />
              ) : null}
            </li>
          );
        })}
      </ul>
      <ShowMore
        hidden={report.threads.length - COLLAPSED_THREADS}
        expanded={expanded}
        onToggle={() => setExpanded(!expanded)}
      />
    </section>
  );
}

function previousPeriod(report: UsageReport): string {
  if (report.previousCost === null) return "At API prices";
  const days = daysBetween(report.from, report.to).length;
  return `${formatCost(report.previousCost)} the ${days === 1 ? "day" : `${days} days`} before`;
}

function Report({
  report,
  period,
  onSelectProject,
}: {
  report: UsageReport;
  period: Period;
  onSelectProject: (project: ProjectSpend) => void;
}) {
  const { total } = report;
  const projectRows = report.projects.map((project) => ({
    key: project.id,
    label: project.name,
    note: project.outside ? "outside bb" : undefined,
    cost: project.cost,
    detail: formatTokens(project.tokens),
    color: seriesColor(project.colorSlot),
    onSelect: () => onSelectProject(project),
  }));
  const totalOfProjects = report.projects.reduce(
    (sum, project) => sum + project.cost,
    0,
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
        <Stat
          label="Cost"
          value={formatCost(total.cost)}
          detail={previousPeriod(report)}
        />
        <Stat
          label="Tokens"
          value={formatTokens(total.tokens)}
          detail={`${formatShare(report.tokens.cacheRead, total.tokens) || "0%"} cache reads`}
        />
        <Stat
          label="Subagents"
          value={formatCost(report.subagentCost)}
          detail={`${formatShare(report.subagentCost, total.cost) || "0%"} of the cost`}
        />
        <Stat
          label="Model responses"
          value={formatTokens(total.responses)}
          detail={`${formatCost(total.responses === 0 ? 0 : total.cost / total.responses)} each`}
        />
      </div>
      <DailyCost report={report} />
      <div className="grid gap-x-8 gap-y-6 @3xl:grid-cols-2">
        <Breakdown
          title="Projects"
          rows={projectRows}
          total={totalOfProjects}
        />
        <Breakdown
          title="Token types"
          rows={tokenTypeRows(report.costs, (key) =>
            formatTokens(report.tokens[key]),
          )}
          total={total.cost}
        />
        <Breakdown
          title="Models"
          rows={modelRows(report.models)}
          total={total.cost}
        />
        <Breakdown
          title="Agents"
          total={total.cost}
          rows={report.agentTypes.map(({ type, agents, cost, tokens }) => ({
            key: type,
            label: type,
            note: agents === 0 ? undefined : `×${agents}`,
            cost,
            detail: formatTokens(tokens),
          }))}
        />
      </div>
      <Threads report={report} period={period} />
      <p className="text-xs text-muted-foreground">
        Costs are what these tokens would cost at API prices, so a subscription
        doesn’t bill them. Claude Code and Codex numbers come from the session
        logs on every connected machine. Antigravity and other ACP agents report
        theirs to bb once per turn, so each of their turns counts as one
        response.
      </p>
    </>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

interface Choice {
  id: string;
  name: string;
}

function DateRange({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (period: Period) => void;
}) {
  return (
    <span className="flex items-center gap-1 text-sm text-muted-foreground">
      <input
        type="date"
        aria-label="First day"
        className={DATE_INPUT}
        value={from}
        max={to}
        onChange={({ target }) =>
          onChange({ from: target.value || null, to: to || null })
        }
      />
      to
      <input
        type="date"
        aria-label="Last day"
        className={DATE_INPUT}
        value={to}
        min={from}
        onChange={({ target }) =>
          onChange({ from: from || null, to: target.value || null })
        }
      />
    </span>
  );
}

function ProviderFilter({
  providers,
  selected,
  onSelect,
}: {
  providers: readonly Choice[];
  selected: Choice | null;
  onSelect: (provider: Choice | null) => void;
}) {
  const choices =
    selected === null || providers.some(({ id }) => id === selected.id)
      ? providers
      : [...providers, selected];
  if (selected === null && choices.length < 2) return null;
  return (
    <div
      role="group"
      aria-label="Provider"
      className="flex flex-wrap items-center gap-1"
    >
      <button
        type="button"
        aria-pressed={selected === null}
        className={FILTER_BUTTON}
        onClick={() => onSelect(null)}
      >
        All providers
      </button>
      {choices.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          aria-pressed={selected?.id === id}
          className={FILTER_BUTTON}
          onClick={() => onSelect({ id, name })}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

function TokenUsagePage() {
  const [period, setPeriod] = useState<Period>({ days: 30 });
  const [provider, setProvider] = useState<Choice | null>(null);
  const [project, setProject] = useState<Choice | null>(null);
  const { data, error } = experimental_useRpcQuery({
    contract: tokenUsageRpcContract,
    method: "usage.report",
    input: {
      period,
      projectId: project?.id ?? null,
      provider: provider?.id ?? null,
    },
  });
  const range =
    "days" in period
      ? { from: data?.from ?? "", to: data?.to ?? "" }
      : { from: period.from ?? "", to: period.to ?? "" };
  return (
    <div className="h-full overflow-y-auto">
      <div className="@container mx-auto flex max-w-5xl flex-col gap-6 p-4">
        <div className="flex flex-wrap items-center gap-1">
          {PRESETS.map(({ days, label }) => (
            <button
              key={label}
              type="button"
              aria-pressed={"days" in period && period.days === days}
              className={FILTER_BUTTON}
              onClick={() => setPeriod({ days })}
            >
              {label}
            </button>
          ))}
          <DateRange {...range} onChange={setPeriod} />
          {project === null ? null : (
            <button
              type="button"
              aria-label={`Stop showing only ${project.name}`}
              className="ml-2 flex items-center gap-1 rounded-md border border-border px-2 py-1 text-sm hover:bg-state-hover"
              onClick={() => setProject(null)}
            >
              {project.name}
              <Icon name="X" className="size-3.5" />
            </button>
          )}
          {data?.collecting === true ? (
            <span className="ml-auto text-xs text-muted-foreground">
              Reading session logs…
            </span>
          ) : null}
        </div>
        <ProviderFilter
          providers={data?.providers ?? []}
          selected={provider}
          onSelect={setProvider}
        />
        {data === undefined ? (
          <Message>{error?.message ?? "Loading…"}</Message>
        ) : data.total.responses === 0 ? (
          <Message>
            {data.collecting
              ? "Reading session logs for the first time takes about a minute."
              : "No tokens used in this period."}
          </Message>
        ) : (
          <Report report={data} period={period} onSelectProject={setProject} />
        )}
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "token-usage",
    title: "Token usage",
    icon: "ChartColumn",
    path: "token-usage",
    component: TokenUsagePage,
    experimental_ownTab: true,
  });
});
