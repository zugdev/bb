import { useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  useBbNavigate,
  type ExperimentalBadge,
} from "@get-bb/plugin-sdk/app";
import { assistantRpcContract } from "./contract.js";
import { FinancesPanel } from "./finances.js";
import { formatDay, formatUpcoming, type Dollar, type FinanceHome, type HabitProgress } from "./home.js";

function useAssistantBadge(): ExperimentalBadge | null {
  const { data } = experimental_useRpcQuery({
    contract: assistantRpcContract,
    method: "assistant.badge",
    input: {},
  });
  const unseen = data?.unseen ?? 0;
  if (unseen === 0) return null;
  return {
    count: unseen,
    label: unseen === 1 ? "1 new notification" : `${unseen} new notifications`,
  };
}

function AssistantPanel() {
  const navigate = useBbNavigate();
  const { data, error } = experimental_useRpcQuery({
    contract: assistantRpcContract,
    method: "assistant.thread",
    input: {},
  });
  const seen = experimental_useRpcMutation({
    contract: assistantRpcContract,
    method: "assistant.seen",
  });
  const markSeen = seen.mutate;
  const threadId = data?.threadId;
  useEffect(() => {
    if (threadId === undefined) return;
    void markSeen({});
    navigate.toThread(threadId, { experimental_replace: true });
  }, [threadId, markSeen, navigate]);
  if (error !== null) {
    return <p className="p-4 text-sm text-muted-foreground">{error.message}</p>;
  }
  return null;
}

type AgendaItem = {
  key: string;
  title: string;
  at: number | null;
  allDay: boolean;
  done: (() => Promise<unknown>) | "event" | null;
};

const ROW_CLASS =
  "-mx-2 flex h-8 min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-sm transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function When({ at, done, allDay = false }: { at: number | null; done: boolean; allDay?: boolean }) {
  if (at === null) return null;
  const overdue = !done && !allDay && at < Date.now();
  return (
    <span className={`shrink-0 text-xs tabular-nums ${overdue ? "text-destructive-text" : "text-muted-foreground"}`}>
      {allDay ? formatDay(at) : formatUpcoming(at)}
    </span>
  );
}

const brlFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const pctFormat = new Intl.NumberFormat("pt-BR", { signDisplay: "exceptZero", maximumFractionDigits: 2 });

function DollarQuote({ dollar }: { dollar: Dollar }) {
  const change = pctFormat.format(dollar.pctChange);
  const tone = change.startsWith("+") ? "text-destructive-text" : "text-success";
  return (
    <li className="flex gap-2 tabular-nums" title="US$ 1 em reais e a variação de hoje">
      <span aria-hidden className="flex size-3.5 shrink-0 justify-center font-medium">$</span>
      <span className="min-w-0">
        Dólar {brlFormat.format(dollar.brl)}
        {change === "0" ? null : <span className={`ml-1.5 ${tone}`}>{change}%</span>}
      </span>
    </li>
  );
}

const dueFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", timeZone: "UTC" });

const formatDueDay = (day: string) => dueFormat.format(new Date(`${day}T00:00:00Z`));

function FinanceLine({ finance }: { finance: FinanceHome }) {
  const parts = [
    finance.checking === null ? null : `Conta ${brlFormat.format(finance.checking)}${finance.checkingDay === null ? "" : ` em ${formatDueDay(finance.checkingDay)}`}`,
    finance.bill === null ? null : `fatura ${finance.bill.account} ${brlFormat.format(finance.bill.total)} vence ${formatDueDay(finance.bill.dueDate)}`,
  ];
  return (
    <li className="flex gap-2 tabular-nums" title="Saldo do último extrato e a próxima fatura">
      <span aria-hidden className="flex shrink-0 justify-center font-medium">R$</span>
      <span className="min-w-0">{parts.filter((part) => part !== null).join(" · ")}</span>
    </li>
  );
}

function AgendaRow({
  item,
  checked,
  onToggle,
  onOpen,
}: {
  item: AgendaItem;
  checked: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const title = (
    <span className={`min-w-0 flex-1 truncate transition-colors ${checked ? "text-muted-foreground line-through" : ""}`}>
      {item.title}
    </span>
  );
  const done = item.done;
  if (done === null || done === "event") {
    const label = done === "event" ? "Calendar event" : "Repeats";
    return (
      <button type="button" className={ROW_CLASS} onClick={onOpen} title={label}>
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Icon name={done === "event" ? "Calendar" : "Repeat"} aria-label={label} className="size-3.5 text-muted-foreground" />
        </span>
        {title}
        <When at={item.at} done={false} allDay={item.allDay} />
      </button>
    );
  }
  return (
    <label className={`${ROW_CLASS} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring`}>
      <span className="relative flex size-4 shrink-0 items-center justify-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className={CHECKBOX_CLASS}
        />
        <Icon
          name="Check"
          aria-hidden
          className="pointer-events-none absolute size-2.5 text-background opacity-0 transition-opacity peer-checked:opacity-100"
        />
      </span>
      {title}
      <When at={item.at} done={checked} />
    </label>
  );
}

const CHECKBOX_CLASS =
  "peer size-3.5 cursor-pointer appearance-none rounded-full border border-muted-foreground/60 transition-colors checked:border-foreground checked:bg-foreground focus-visible:outline-none";

const NARROW_DAYS = 14;

function HabitDays({ habit, today }: { habit: HabitProgress; today: boolean }) {
  const { recent } = habit;
  return (
    <span
      className="flex shrink-0 gap-0.5"
      title={`${habit.streak} day streak, ${habit.last30} of the last 30 days, ${habit.total} total`}
    >
      {recent.map((done, index) => {
        const filled = index === recent.length - 1 ? today : done;
        const narrowHidden = index < recent.length - NARROW_DAYS ? "max-sm:hidden" : "";
        return (
          <span
            key={index}
            className={`size-2 shrink-0 rounded-[2px] ${narrowHidden} ${filled ? "bg-success" : "bg-foreground/10"}`}
          />
        );
      })}
    </span>
  );
}

function HabitRow({ habit, onToggle }: { habit: HabitProgress; onToggle: () => Promise<unknown> }) {
  const [pending, setPending] = useState<{ checked: boolean; from: boolean } | null>(null);
  const checked = pending !== null && pending.from === habit.doneToday ? pending.checked : habit.doneToday;
  return (
    <label className={`${ROW_CLASS} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring`}>
      <span className="relative flex size-4 shrink-0 items-center justify-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={() => {
            setPending({ checked: !checked, from: habit.doneToday });
            onToggle().catch(() => setPending(null));
          }}
          className={CHECKBOX_CLASS}
        />
        <Icon
          name="Check"
          aria-hidden
          className="pointer-events-none absolute size-2.5 text-background opacity-0 transition-opacity peer-checked:opacity-100"
        />
      </span>
      <span className="min-w-0 flex-1 truncate">{habit.title}</span>
      <HabitDays habit={habit} today={checked} />
    </label>
  );
}

function AssistantHomeSection() {
  const navigate = useBbNavigate();
  const { data } = experimental_useRpcQuery({
    contract: assistantRpcContract,
    method: "assistant.home",
    input: {},
  });
  const todoDone = experimental_useRpcMutation({
    contract: assistantRpcContract,
    method: "assistant.todoDone",
  });
  const habitToggle = experimental_useRpcMutation({
    contract: assistantRpcContract,
    method: "assistant.habitToggle",
  });
  const reminderDone = experimental_useRpcMutation({
    contract: assistantRpcContract,
    method: "assistant.reminderDone",
  });
  const openAssistant = () => navigate.toPluginPanel("assistant");
  const [checked, setChecked] = useState<ReadonlyMap<string, AgendaItem>>(new Map());
  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  useEffect(
    () => () => {
      for (const item of checkedRef.current.values()) {
        if (typeof item.done === "function") void item.done();
      }
    },
    [],
  );
  const toggle = (item: AgendaItem) =>
    setChecked((current) => {
      const next = new Map(current);
      if (!next.delete(item.key)) next.set(item.key, item);
      return next;
    });
  const items: AgendaItem[] = [
    ...(data?.todos ?? []).map((todo) => ({
      key: `todo:${todo.id}`,
      title: todo.title,
      at: todo.dueAt,
      allDay: false,
      done: () => todoDone.mutate({ id: todo.id }),
    })),
    ...(data?.reminders ?? []).map((reminder) => ({
      key: `reminder:${reminder.id}`,
      title: reminder.name,
      at: reminder.nextRunAt,
      allDay: false,
      done: reminder.repeats ? null : () => reminderDone.mutate({ id: reminder.id }),
    })),
    ...(data?.events ?? []).map((event) => ({
      key: `event:${event.at}:${event.title}`,
      title: event.title,
      at: event.at,
      allDay: event.allDay,
      done: "event" as const,
    })),
  ].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return (
    <section className="flex flex-col rounded-xl bg-surface-recessed px-4 py-2">
      {data?.habits.map((habit) => (
        <HabitRow key={habit.id} habit={habit} onToggle={() => habitToggle.mutate({ id: habit.id })} />
      ))}
      {data === undefined ? null : items.length === 0 ? (
        <p className="flex h-8 items-center text-sm text-muted-foreground">Nothing due today or tomorrow.</p>
      ) : (
        items.map((item) => (
          <AgendaRow
            key={item.key}
            item={item}
            checked={checked.has(item.key)}
            onToggle={() => toggle(item)}
            onOpen={openAssistant}
          />
        ))
      )}
      <button type="button" className={`${ROW_CLASS} text-muted-foreground hover:text-foreground`} onClick={openAssistant}>
        <span className="flex size-4 shrink-0 items-center justify-center">
          <Icon name="Plus" aria-hidden className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1 truncate">Ask the assistant or add a reminder</span>
      </button>
      {data?.news.length || data?.dollar || data?.finance ? (
        <ul className="mt-1 flex flex-col gap-1 border-t border-border-hairline pt-2 pb-1 text-xs text-muted-foreground">
          {data.dollar ? <DollarQuote dollar={data.dollar} /> : null}
          {data.finance ? <FinanceLine finance={data.finance} /> : null}
          {data.news.map((line) => (
            <li key={line} className="flex gap-2">
              <Icon name="News01" aria-hidden className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0">{line}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export default definePluginApp((app) => {
  app.slots.homepageSection({
    id: "assistant",
    title: "Assistant",
    component: AssistantHomeSection,
    experimental_placement: "lead",
  });
  app.slots.navPanel({
    id: "assistant",
    title: "Assistant",
    icon: "Bot",
    path: "assistant",
    component: AssistantPanel,
    experimental_ownTab: true,
    experimental_useBadge: useAssistantBadge,
  });
  app.slots.navPanel({
    id: "finances",
    title: "Finances",
    icon: "ChartColumn",
    path: "finances",
    component: FinancesPanel,
    experimental_ownTab: true,
  });
});
