import { createContext, useContext, useEffect, useState } from "react";
import {
  experimental_saveFile,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  ThreadChat,
} from "@get-bb/plugin-sdk/app";
import { assistantRpcContract, FINANCE_LOCKED, type FinanceDashboard } from "./contract.js";

const TOKEN_KEY = "assistant:financeToken";
const FinanceSession = createContext<{ token: string; lock: () => void }>({ token: "", lock: () => {} });

const PERIODS = [
  { months: 1, label: "Mês" },
  { months: 3, label: "3 meses" },
  { months: 6, label: "6 meses" },
  { months: 12, label: "12 meses" },
] as const;

const cn = (...classes: string[]) => classes.join(" ");

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const brlCents = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const MONTH_NAMES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function monthLabel(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
}

function dayLabel(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}

const SECTION_TITLE = "text-xs font-medium uppercase tracking-wide text-muted-foreground";

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border px-2.5 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="truncate text-sm font-semibold tabular-nums">{brl.format(value)}</span>
    </div>
  );
}

const MONTH_NAMES_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

function longMonth(month: string): string {
  return `${MONTH_NAMES_LONG[Number(month.slice(5, 7)) - 1] ?? month} ${month.slice(0, 4)}`;
}

function shiftMonth(month: string, count: number): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}

function MonthlyFlow({ months, from, to, onSelect }: { months: FinanceDashboard["months"]; from: string; to: string; onSelect: (month: string) => void }) {
  const max = Math.max(1, ...months.flatMap((month) => [month.spent, month.income]));
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <h3 className={SECTION_TITLE}>Entrou e saiu por mês</h3>
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-2 rounded-sm bg-diff-added" />
          Entrou
        </span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-2 rounded-sm bg-diff-removed" />
          Saiu
        </span>
      </div>
      <div className="flex h-32 items-end gap-2" role="table" aria-label="Entrou e saiu por mês">
        {months.map((month) => (
          <button
            key={month.month}
            type="button"
            role="row"
            aria-current={month.month >= from.slice(0, 7) && month.month <= to.slice(0, 7) ? "true" : undefined}
            className="group flex h-full min-w-0 flex-1 flex-col items-center gap-1 rounded-md opacity-40 hover:bg-state-hover aria-[current=true]:opacity-100"
            title={`${longMonth(month.month)}: entrou ${brl.format(month.income)}, saiu ${brl.format(month.spent)}`}
            onClick={() => onSelect(month.month)}
          >
            <div className="flex w-full flex-1 items-end justify-center gap-0.5">
              <div role="cell" className="w-1/3 max-w-3 rounded-t bg-diff-added" style={{ height: `${(Math.max(0, month.income) / max) * 100}%` }} />
              <div role="cell" className="w-1/3 max-w-3 rounded-t bg-diff-removed" style={{ height: `${(month.spent / max) * 100}%` }} />
            </div>
            <span className="text-xs text-muted-foreground">{monthLabel(month.month)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function BreakdownTxns({ from, to, by, name }: { from: string; to: string; by: "category" | "counterparty"; name: string }) {
  const { token } = useContext(FinanceSession);
  const { data, error } = experimental_useRpcQuery({ contract: assistantRpcContract, method: "assistant.financeTxns", input: { token, from, to, by, name } });
  if (error !== null) return <p className="py-1 text-xs text-muted-foreground">{error.message}</p>;
  if (data === undefined) return <p className="py-1 text-xs text-muted-foreground">Carregando…</p>;
  return (
    <ul className="flex flex-col gap-1 border-l border-border py-1 pl-3">
      {data.map((txn) => (
        <li key={txn.key} className="flex items-baseline gap-2 text-xs" title={`${txn.account}${txn.category === null ? "" : ` · ${txn.category}`}`}>
          <span className="shrink-0 tabular-nums text-muted-foreground">{dayLabel(txn.day).slice(0, 5)}</span>
          <span className="min-w-0 truncate">{txn.description}</span>
          <span className="ml-auto shrink-0 tabular-nums">{brlCents.format(-txn.value)}</span>
        </li>
      ))}
    </ul>
  );
}

function BudgetEditor({ category, budget }: { category: string; budget: number | null }) {
  const { token } = useContext(FinanceSession);
  const save = experimental_useRpcMutation({ contract: assistantRpcContract, method: "assistant.financeBudget" });
  const [value, setValue] = useState(budget === null ? "" : String(budget));
  const amount = Number(value.replace(",", "."));
  return (
    <form
      className="flex items-center gap-2 py-1 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        void save.mutate({ token, category, amount: value.trim() === "" ? null : amount });
      }}
    >
      <label htmlFor={`budget-${category}`} className="text-muted-foreground">
        Orçamento por mês
      </label>
      <input
        id={`budget-${category}`}
        inputMode="decimal"
        placeholder="sem limite"
        value={value}
        className="w-24 rounded border border-border bg-transparent px-2 py-0.5 tabular-nums"
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" disabled={value.trim() !== "" && !(amount > 0)} className="rounded px-2 py-0.5 hover:bg-state-hover disabled:opacity-30">
        Salvar
      </button>
    </form>
  );
}

function budgetTone(spent: number, limit: number): string {
  if (spent > limit) return "bg-diff-removed";
  if (spent >= limit * 0.8) return "bg-warning";
  return "bg-diff-added";
}

function Breakdown({
  title,
  rows,
  total,
  by,
  from,
  to,
  budgets = null,
  months = 1,
}: {
  title: string;
  rows: FinanceDashboard["byCategory"];
  total: number;
  by: "category" | "counterparty";
  from: string;
  to: string;
  budgets?: FinanceDashboard["budgets"] | null;
  months?: number;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const unspent = budgets === null ? [] : Object.keys(budgets).filter((name) => !rows.some((row) => row.name === name)).map((name) => ({ name, total: 0, count: 0 }));
  const all = [...rows, ...unspent];
  if (all.length === 0) return null;
  const max = Math.max(1, rows[0]?.total ?? 0);
  return (
    <section className="flex flex-col gap-2">
      <h3 className={SECTION_TITLE}>{title}</h3>
      <ul className="flex flex-col gap-1.5">
        {all.map((row) => {
          const budget = budgets?.[row.name] ?? null;
          const limit = budget === null ? null : budget * months;
          return (
            <li key={row.name} className="flex flex-col gap-0.5">
              <button
                type="button"
                aria-expanded={open === row.name}
                title={`${row.count} lançamentos`}
                className="-mx-1 flex items-baseline gap-2 rounded px-1 text-left text-sm hover:bg-state-hover"
                onClick={() => setOpen(open === row.name ? null : row.name)}
              >
                <span className="min-w-0 truncate">{row.name}</span>
                <span className="ml-auto tabular-nums">
                  {brl.format(row.total)}
                  {limit === null ? null : <span className="text-muted-foreground"> / {brl.format(limit)}</span>}
                </span>
                <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">
                  {limit !== null ? `${Math.round((row.total / limit) * 100)}%` : total > 0 ? `${Math.round((row.total / total) * 100)}%` : ""}
                </span>
              </button>
              <div className="h-1 rounded-full bg-muted">
                {limit === null ? (
                  <div className="h-1 rounded-full bg-foreground/60" style={{ width: `${(row.total / max) * 100}%` }} />
                ) : (
                  <div className={cn("h-1 rounded-full", budgetTone(row.total, limit))} style={{ width: `${Math.min(1, row.total / limit) * 100}%` }} />
                )}
              </div>
              {open === row.name ? (
                <>
                  {by === "category" ? <BudgetEditor category={row.name} budget={budget} /> : null}
                  <BreakdownTxns from={from} to={to} by={by} name={row.name} />
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Projection({ projection }: { projection: NonNullable<FinanceDashboard["projection"]> }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className={SECTION_TITLE}>Próximos meses</h3>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="py-1 text-left font-normal">Mês</th>
            <th className="py-1 text-right font-normal">{projection.salary === null ? "Entra" : "Salário"}</th>
            {projection.salary === null ? null : <th className="py-1 text-right font-normal">Extra</th>}
            <th className="py-1 text-right font-normal">Gasto usual</th>
            <th className="py-1 text-right font-normal">Parcelas</th>
            <th className="py-1 text-right font-normal">Sobra</th>
          </tr>
        </thead>
        <tbody>
          {projection.months.map((month) => (
            <tr key={month.month} className="border-t border-border">
              <td className="py-1">{monthLabel(month.month)}</td>
              <td className="py-1 text-right">{brl.format(month.income)}</td>
              {projection.salary === null ? null : <td className="py-1 text-right text-muted-foreground">+{brl.format(month.extra)}</td>}
              <td className="py-1 text-right">{brl.format(month.usual)}</td>
              <td className="py-1 text-right">{brl.format(month.installments)}</td>
              <td className={cn("py-1 text-right font-medium", month.left < 0 ? "text-destructive-text" : "")}>{brl.format(month.left)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">
        {projection.salary === null
          ? `Entrada e gasto usual são a média de ${longMonth(projection.baseFrom)} a ${longMonth(projection.baseTo)}, sem parcelas.`
          : `Salário convertido pela cotação de hoje. Extra é a média do que entrou acima dele e gasto usual a média sem parcelas, de ${longMonth(projection.baseFrom)} a ${longMonth(projection.baseTo)}. Sobra não conta o extra.`}{" "}
        Parcelas são as que já estão nas faturas; compras novas parceladas não entram.
      </p>
    </section>
  );
}

interface Period {
  months: number;
  end: string | null;
}

function Dashboard({ data, period, setPeriod }: { data: FinanceDashboard; period: Period; setPeriod: (period: Period) => void }) {
  const latest = data.months.at(-1)?.month ?? data.to.slice(0, 7);
  const end = data.to.slice(0, 7);
  const start = data.from.slice(0, 7);
  const { token, lock } = useContext(FinanceSession);
  const exportCsv = experimental_useRpcMutation({ contract: assistantRpcContract, method: "assistant.financeCsv" });
  const ask = experimental_useRpcMutation({ contract: assistantRpcContract, method: "assistant.financeAsk" });
  const download = async () => {
    const { csv, fileName } = await exportCsv.mutate({ token });
    await experimental_saveFile({ fileName, blob: new Blob([csv], { type: "text/csv" }) });
  };
  const checking = data.accounts.filter((account) => account.balance !== null);
  return (
    <div className="flex flex-col gap-5 p-4">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Período anterior"
          className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-state-hover"
          onClick={() => setPeriod({ months: period.months, end: shiftMonth(end, -period.months) })}
        >
          ‹
        </button>
        <span className="min-w-0 flex-1 truncate text-center text-sm font-medium">
          {start === end ? longMonth(end) : `${longMonth(start)} a ${longMonth(end)}`}
        </span>
        <button
          type="button"
          aria-label="Próximo período"
          disabled={end >= latest}
          className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-state-hover disabled:opacity-30"
          onClick={() => setPeriod({ months: period.months, end: shiftMonth(end, period.months) > latest ? latest : shiftMonth(end, period.months) })}
        >
          ›
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {PERIODS.map((option) => (
          <button
            key={option.months}
            type="button"
            aria-pressed={period.months === option.months}
            className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-state-hover aria-pressed:bg-state-active aria-pressed:text-foreground"
            onClick={() => setPeriod({ months: option.months, end: period.end })}
          >
            {option.label}
          </button>
        ))}
        <button type="button" className="ml-auto rounded-md px-2 py-1 text-sm hover:bg-state-hover" onClick={() => void download()}>
          Exportar CSV
        </button>
        <button type="button" className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-state-hover" onClick={lock}>
          Bloquear
        </button>
      </div>
      <p className="text-xs text-muted-foreground">Dados até {data.newestDay === null ? "o extrato mais recente" : dayLabel(data.newestDay)}.</p>
      <div className="grid grid-cols-3 gap-1.5">
        <Stat label="Entrou" value={data.income} />
        <Stat label="Saiu" value={data.spent} />
        <Stat label="Sobrou" value={data.income - data.spent} />
      </div>
      <MonthlyFlow months={data.months} from={data.from} to={data.to} onSelect={(month) => setPeriod({ months: 1, end: month })} />
      <Breakdown title="Gastos por categoria" rows={data.byCategory} total={data.spent} by="category" from={data.from} to={data.to} budgets={data.budgets} months={period.months} />
      <Breakdown title="Para quem foi" rows={data.topMerchants} total={data.spent} by="counterparty" from={data.from} to={data.to} />
      {data.projection === null ? null : <Projection projection={data.projection} />}
      {data.uncategorized.length > 0 ? (
        <section className="flex flex-col gap-2">
          <div className="flex items-center">
            <h3 className={SECTION_TITLE}>Sem categoria</h3>
            <button
              type="button"
              disabled={ask.isPending}
              className="ml-auto rounded-md px-2 py-1 text-sm hover:bg-state-hover disabled:opacity-50"
              onClick={() => void ask.mutate({ token })}
            >
              Categorizar no chat
            </button>
          </div>
          <ul className="flex flex-col gap-1">
            {data.uncategorized.map((row) => (
              <li key={row.name} className="flex items-baseline gap-2 text-sm" title={row.example}>
                <span className="min-w-0 truncate">{row.name}</span>
                <span className="ml-auto tabular-nums">{brl.format(row.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {checking.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className={SECTION_TITLE}>Saldo em conta</h3>
          <ul className="flex flex-col gap-1">
            {checking.map((account) => (
              <li key={account.label} className="flex items-baseline gap-2 text-sm">
                <span className="min-w-0 truncate">{account.label}</span>
                <span className="ml-auto tabular-nums">{brl.format(account.balance!)}</span>
                <span className="text-xs text-muted-foreground">{account.balanceDay === null ? "" : dayLabel(account.balanceDay)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="break-all text-xs text-muted-foreground">Arquivo único: {data.ledgerPath}</p>
    </div>
  );
}

const VIEWS = [
  { id: "dashboard", label: "Painel" },
  { id: "chat", label: "Chat" },
] as const;

function PinGate({ onUnlock }: { onUnlock: (token: string) => void }) {
  const state = experimental_useRpcQuery({ contract: assistantRpcContract, method: "assistant.financeLock", input: {} });
  const unlock = experimental_useRpcMutation({ contract: assistantRpcContract, method: "assistant.financeUnlock" });
  const [pin, setPin] = useState("");
  const [first, setFirst] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  if (state.data === undefined) return null;
  const creating = !state.data.hasPin;
  const submit = async (entered: string) => {
    setPin("");
    if (creating && first === null) {
      setFirst(entered);
      setMessage(null);
      return;
    }
    if (creating && first !== entered) {
      setFirst(null);
      setMessage("Os PINs não batem. Tente de novo.");
      return;
    }
    const result = await unlock.mutate({ pin: entered });
    if (result.token !== null) return onUnlock(result.token);
    setMessage(
      result.blockedUntil === null
        ? "PIN errado."
        : `Muitas tentativas. Tente de novo às ${new Date(result.blockedUntil).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.`,
    );
  };
  const title = !creating ? "Digite seu PIN" : first === null ? "Crie um PIN de 4 dígitos" : "Confirme o PIN";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-4">
      <label htmlFor="finance-pin" className="text-sm font-medium">
        {title}
      </label>
      <input
        id="finance-pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        maxLength={4}
        value={pin}
        className="w-32 rounded-md border border-border bg-transparent px-3 py-2 text-center text-base tracking-[0.5em]"
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "").slice(0, 4);
          setPin(digits);
          if (digits.length === 4) void submit(digits);
        }}
      />
      <p className="h-5 text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

export function FinancesPanel() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY));
  if (token === null) {
    return (
      <PinGate
        onUnlock={(unlocked) => {
          sessionStorage.setItem(TOKEN_KEY, unlocked);
          setToken(unlocked);
        }}
      />
    );
  }
  const lock = () => {
    sessionStorage.removeItem(TOKEN_KEY);
    setToken(null);
  };
  return (
    <FinanceSession.Provider value={{ token, lock }}>
      <UnlockedFinances />
    </FinanceSession.Provider>
  );
}

function UnlockedFinances() {
  const { token, lock } = useContext(FinanceSession);
  const [period, setPeriod] = useState<Period>({ months: 1, end: null });
  const [view, setView] = useState<"dashboard" | "chat">("dashboard");
  const thread = experimental_useRpcQuery({ contract: assistantRpcContract, method: "assistant.financeThread", input: { token } });
  const finance = experimental_useRpcQuery({ contract: assistantRpcContract, method: "assistant.finance", input: { token, ...period } });
  const locked = [thread.error, finance.error].some((error) => error?.message.includes(FINANCE_LOCKED) === true);
  useEffect(() => {
    if (locked) lock();
  }, [locked, lock]);
  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div role="tablist" className="flex gap-1 border-b border-border p-2 @3xl:hidden">
        {VIEWS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={view === option.id}
            className="flex-1 rounded-md py-1.5 text-sm text-muted-foreground aria-selected:bg-state-active aria-selected:text-foreground"
            onClick={() => setView(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className={cn("min-w-0 flex-1 overflow-y-auto @3xl:block @3xl:border-r @3xl:border-border", view === "dashboard" ? "block" : "hidden")}>
          {finance.error !== null ? (
            <p className="p-4 text-sm text-muted-foreground">{finance.error.message}</p>
          ) : finance.data === undefined ? null : (
            <Dashboard data={finance.data} period={period} setPeriod={setPeriod} />
          )}
        </div>
        <div className={cn("min-h-0 w-full flex-col @3xl:flex @3xl:w-[44%] @3xl:min-w-80", view === "chat" ? "flex" : "hidden")}>
          {thread.data === undefined ? null : (
            <ThreadChat threadId={thread.data.threadId} variant="compact" layout="contained" className="min-h-0 flex-1" />
          )}
        </div>
      </div>
    </div>
  );
}
