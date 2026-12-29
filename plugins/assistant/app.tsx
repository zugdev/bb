import { useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  useBbNavigate,
  useSettings,
  type ExperimentalBadge,
} from "@get-bb/plugin-sdk/app";
import { assistantRpcContract } from "./contract.js";
import { FinancesPanel } from "./finances.js";
import { formatDay, formatUpcoming, localDay, type Dollar, type FinanceHome, type HabitProgress, type Todo } from "./home.js";

const FINANCES_STORAGE_KEY = "bb.assistant.finances";

function useRememberFinances(): void {
  const enabled = useSettings().values?.finances;
  useEffect(() => {
    if (enabled !== undefined) localStorage.setItem(FINANCES_STORAGE_KEY, String(enabled));
  }, [enabled]);
}

function useAssistantBadge(): ExperimentalBadge | null {
  useRememberFinances();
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
  todo: Todo | null;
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
  const { bill } = finance;
  return (
    <li className="flex gap-2 tabular-nums" title="Próxima fatura">
      <span aria-hidden className="flex shrink-0 justify-center font-medium">R$</span>
      <span className="min-w-0">
        Fatura {bill.account} {brlFormat.format(bill.total)} vence {formatDueDay(bill.dueDate)}
      </span>
    </li>
  );
}

function Checkbox({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <label className="-m-2 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
      <span className="relative flex size-4 items-center justify-center">
        <input type="checkbox" aria-label={label} checked={checked} onChange={onChange} className={CHECKBOX_CLASS} />
        <Icon
          name="Check"
          aria-hidden
          className="pointer-events-none absolute size-2.5 text-background opacity-0 transition-opacity peer-checked:opacity-100"
        />
      </span>
    </label>
  );
}

const FIELD_CLASS =
  "w-full min-w-0 rounded-md border border-border-hairline bg-background px-2 py-1.5 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";

function toDateTimeInput(at: number): string {
  return new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

type TodoChange = Pick<Todo, "title" | "dueAt" | "notes">;

function TodoEditor({ todo, onSave, onDelete }: { todo: Todo; onSave: (change: TodoChange) => void; onDelete: () => void }) {
  const [title, setTitle] = useState(todo.title);
  const [notes, setNotes] = useState(todo.notes);
  const save = (change: Partial<TodoChange>) => {
    const next = { title: title.trim() || todo.title, dueAt: todo.dueAt, notes, ...change };
    if (next.title !== todo.title || next.dueAt !== todo.dueAt || next.notes !== todo.notes) onSave(next);
  };
  return (
    <div className="mb-2 flex flex-col gap-2 pl-6.5">
      <input className={FIELD_CLASS} value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => save({})} />
      <textarea
        className={`${FIELD_CLASS} min-h-20 resize-y`}
        placeholder="Notas e contexto"
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        onBlur={() => save({})}
      />
      <div className="flex items-center gap-2">
        <input
          type="datetime-local"
          aria-label="Vencimento"
          className={`${FIELD_CLASS} flex-1`}
          value={todo.dueAt === null ? "" : toDateTimeInput(todo.dueAt)}
          onChange={(event) => save({ dueAt: event.target.value === "" ? null : new Date(event.target.value).getTime() })}
        />
        <button
          type="button"
          aria-label="Remover"
          title="Remover"
          onClick={onDelete}
          className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-state-hover hover:text-destructive-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon name="X" aria-hidden className="size-4" />
        </button>
      </div>
    </div>
  );
}

function AgendaRow({
  item,
  checked,
  expanded,
  onToggle,
  onExpand,
  onOpen,
  onSave,
  onDelete,
}: {
  item: AgendaItem;
  checked: boolean;
  expanded: boolean;
  onToggle: () => void;
  onExpand: () => void;
  onOpen: () => void;
  onSave: (change: TodoChange) => void;
  onDelete: () => void;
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
  const todo = item.todo;
  return (
    <div className="flex flex-col">
      <div className={ROW_CLASS}>
        <Checkbox checked={checked} label={item.title} onChange={onToggle} />
        <button
          type="button"
          aria-expanded={todo === null ? undefined : expanded}
          className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none"
          onClick={todo === null ? onOpen : onExpand}
        >
          {title}
          {todo !== null && todo.notes !== "" && !expanded ? (
            <Icon name="Note" aria-label="Tem notas" className="size-3 shrink-0 text-muted-foreground" />
          ) : null}
          <When at={item.at} done={checked} />
        </button>
      </div>
      {expanded && todo !== null ? <TodoEditor todo={todo} onSave={onSave} onDelete={onDelete} /> : null}
    </div>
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

const monthFormat = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" });
const WEEKDAYS = ["S", "T", "Q", "Q", "S", "S", "D"];

function HabitCalendar({ habit, onToggleDay }: { habit: HabitProgress; onToggleDay: (day: string) => Promise<unknown> }) {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setToggled(new Set()), [habit.days]);
  const done = new Set(habit.days);
  const today = localDay(Date.now());
  const leading = (month.getDay() + 6) % 7;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const days = Array.from({ length }, (_, index) => localDay(new Date(month.getFullYear(), month.getMonth(), index + 1).getTime()));
  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const flip = (day: string) => {
    setToggled((current) => {
      const next = new Set(current);
      if (!next.delete(day)) next.add(day);
      return next;
    });
    onToggleDay(day).catch(() => setToggled(new Set()));
  };
  const navClass =
    "flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30";
  return (
    <div className="mb-2 flex max-w-80 flex-col gap-1 pl-6.5">
      <div className="flex items-center justify-between">
        <button type="button" aria-label="Mês anterior" className={navClass} onClick={() => shift(-1)}>
          <Icon name="ChevronLeft" aria-hidden className="size-4" />
        </button>
        <span className="text-xs font-medium capitalize">{monthFormat.format(month)}</span>
        <button type="button" aria-label="Próximo mês" className={navClass} disabled={days.at(-1)! >= today} onClick={() => shift(1)}>
          <Icon name="ChevronRight" aria-hidden className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {WEEKDAYS.map((weekday, index) => (
          <span key={index} className="text-muted-foreground">
            {weekday}
          </span>
        ))}
        {Array.from({ length: leading }, (_, index) => (
          <span key={`blank-${index}`} />
        ))}
        {days.map((day) => {
          const filled = done.has(day) !== toggled.has(day);
          return (
            <button
              key={day}
              type="button"
              aria-pressed={filled}
              disabled={day > today}
              onClick={() => flip(day)}
              className={`aspect-square rounded-md tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 ${
                filled ? "bg-success text-background" : "bg-foreground/5 hover:bg-state-hover"
              } ${day === today ? "font-semibold ring-1 ring-foreground/40" : ""}`}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function HabitRow({ habit, onToggleDay }: { habit: HabitProgress; onToggleDay: (day: string) => Promise<unknown> }) {
  const [pending, setPending] = useState<{ checked: boolean; from: boolean } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const checked = pending !== null && pending.from === habit.doneToday ? pending.checked : habit.doneToday;
  return (
    <div className="flex flex-col">
      <div className={ROW_CLASS}>
        <Checkbox
          checked={checked}
          label={habit.title}
          onChange={() => {
            setPending({ checked: !checked, from: habit.doneToday });
            onToggleDay(localDay(Date.now())).catch(() => setPending(null));
          }}
        />
        <button
          type="button"
          aria-expanded={expanded}
          className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-none"
          onClick={() => setExpanded(!expanded)}
        >
          <span className="min-w-0 flex-1 truncate">{habit.title}</span>
          <HabitDays habit={habit} today={checked} />
        </button>
      </div>
      {expanded ? <HabitCalendar habit={habit} onToggleDay={onToggleDay} /> : null}
    </div>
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
  const todoUpdate = experimental_useRpcMutation({
    contract: assistantRpcContract,
    method: "assistant.todoUpdate",
  });
  const todoDelete = experimental_useRpcMutation({
    contract: assistantRpcContract,
    method: "assistant.todoDelete",
  });
  const newsRefresh = experimental_useRpcMutation({
    contract: assistantRpcContract,
    method: "assistant.newsRefresh",
  });
  const [expanded, setExpanded] = useState<string | null>(null);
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
      todo,
    })),
    ...(data?.reminders ?? []).map((reminder) => ({
      key: `reminder:${reminder.id}`,
      title: reminder.name,
      at: reminder.nextRunAt,
      allDay: false,
      done: reminder.repeats ? null : () => reminderDone.mutate({ id: reminder.id }),
      todo: null,
    })),
    ...(data?.events ?? []).map((event) => ({
      key: `event:${event.at}:${event.title}`,
      title: event.title,
      at: event.at,
      allDay: event.allDay,
      done: "event" as const,
      todo: null,
    })),
  ].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return (
    <section className="flex flex-col rounded-xl bg-surface-recessed px-4 py-2">
      {data?.habits.map((habit) => (
        <HabitRow key={habit.id} habit={habit} onToggleDay={(day) => habitToggle.mutate({ id: habit.id, day })} />
      ))}
      {data === undefined ? null : items.length === 0 ? (
        <p className="flex h-8 items-center text-sm text-muted-foreground">Nothing due today or tomorrow.</p>
      ) : (
        items.map((item) => (
          <AgendaRow
            key={item.key}
            item={item}
            checked={checked.has(item.key)}
            expanded={expanded === item.key}
            onToggle={() => toggle(item)}
            onExpand={() => setExpanded(expanded === item.key ? null : item.key)}
            onOpen={openAssistant}
            onSave={(change) => {
              if (item.todo !== null) void todoUpdate.mutate({ id: item.todo.id, ...change });
            }}
            onDelete={() => {
              if (item.todo !== null) void todoDelete.mutate({ id: item.todo.id });
            }}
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
              <span className="min-w-0 flex-1 break-words">{line}</span>
            </li>
          ))}
          <li>
            <button
              type="button"
              disabled={newsRefresh.isPending}
              onClick={() => void newsRefresh.mutate({})}
              className="-mx-1 flex items-center gap-2 rounded-md px-1 py-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Icon name="Refresh" aria-hidden className="size-3.5 shrink-0" />
              {newsRefresh.isPending ? "Pedindo novas notícias…" : "Trocar notícias"}
            </button>
          </li>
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
  if (localStorage.getItem(FINANCES_STORAGE_KEY) === "true") {
    app.slots.navPanel({
      id: "finances",
      title: "Finances",
      icon: "ChartColumn",
      path: "finances",
      component: FinancesPanel,
      experimental_ownTab: true,
    });
  }
});
