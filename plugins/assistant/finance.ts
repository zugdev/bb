import { z } from "zod";

export const faturaSchema = z.object({
  card: z.string().min(1).describe("Card name, such as Nubank or Itaú Visa"),
  total: z.number(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  closingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
});
export type Fatura = z.infer<typeof faturaSchema>;

export function upsertFatura(faturas: readonly Fatura[], fatura: Fatura): Fatura[] {
  return [...faturas.filter((existing) => existing.card !== fatura.card || existing.dueDate !== fatura.dueDate), fatura]
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(-36);
}

export interface Txn {
  key: string;
  account: string;
  card: boolean;
  day: string;
  description: string;
  merchant: string;
  value: number;
  currency: string;
  category: string | null;
  pending: boolean;
  installment: { number: number; total: number } | null;
  billMonth: string | null;
  method: string | null;
  counterparty: string | null;
  holder: string | null;
}

export const INTERNAL_CATEGORY = "Interno";
const INTERNAL_CATEGORIES = new Set([
  INTERNAL_CATEGORY,
  "Credit card payment",
  "Same person transfer",
  "Same person transfer - Cash",
  "Same person transfer - PIX",
  "Same person transfer - TED",
  "Investments",
  "Automatic investment",
  "Fixed income",
  "Mutual funds",
  "Variable income",
  "Margin",
  "Pension",
]);
const INTERNAL_OPERATIONS = new Set(["PAGAMENTO_FATURA", "PAGAMENTO"]);
const LARGE_CHARGE = 1000;
const MANY_INSTALLMENTS = 6;
const DAY_MS = 86_400_000;

export function merchantName(description: string): string {
  return description
    .toLowerCase()
    .replace(/\b(parc(ela)?|pg|pag)\b/g, " ")
    .replace(/[^a-zà-ú]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function parseInstallment(description: string): { number: number; total: number } | null {
  const match = /parc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/i.exec(description) ?? /(\d{1,2})\/(\d{1,2})\s*$/.exec(description);
  if (match === null) return null;
  const number = Number(match[1]);
  const total = Number(match[2]);
  return total > 1 && number >= 1 && number <= total ? { number, total } : null;
}

export function makeTxn(input: { key: string; account: string; card: boolean; day: string; description: string; value: number; billMonth: string | null }): Txn {
  return {
    ...input,
    value: Math.round(input.value * 100) / 100,
    merchant: merchantName(input.description),
    currency: "BRL",
    category: null,
    pending: false,
    installment: parseInstallment(input.description),
    method: null,
    counterparty: null,
    holder: null,
  };
}

const INTERNAL_DESCRIPTION = /pag(amen)?to\.? (de |da )?fatura|pag fatura|fatura (do )?cart|pagamento recebido|aplica[cç][aã]o|resgate|\b(rdb|cdb)\b|dinheiro guardado|dinheiro resgatado/i;

export function isInternal(txn: Txn): boolean {
  return (
    (txn.category !== null && INTERNAL_CATEGORIES.has(txn.category)) ||
    (txn.method !== null && INTERNAL_OPERATIONS.has(txn.method)) ||
    INTERNAL_DESCRIPTION.test(`${txn.method ?? ""} ${txn.description}`)
  );
}

export const INCOME_CATEGORY = "Renda";

export function isSpending(txn: Txn): boolean {
  return txn.value < 0 && !isInternal(txn) && txn.category !== INCOME_CATEGORY;
}

export function incomeValue(txn: Txn): number {
  if (txn.category === INCOME_CATEGORY) return txn.value;
  return txn.value > 0 && !txn.card && !isInternal(txn) ? txn.value : 0;
}

const round = (value: number) => Math.round(value * 100) / 100;

export const categoryRuleSchema = z.object({
  match: z.string().trim().min(2).describe("Words to look for in the counterparty or description, such as a person's or a store's name, or one transaction's exact key from the ledger"),
  category: z.string().trim().min(1),
});
export type CategoryRule = z.infer<typeof categoryRuleSchema>;

const HINT_CATEGORIES: Record<string, string> = {
  restaurante: "Restaurantes",
  alimentação: "Restaurantes",
  supermercado: "Mercado",
  transporte: "Transporte",
  veículos: "Transporte",
  saúde: "Saúde",
  lazer: "Lazer",
  hobby: "Lazer",
  serviços: "Serviços",
  educação: "Educação",
  vestuário: "Compras",
  turismo: "Viagem",
  impostos: "Impostos",
};

const KNOWN_MERCHANTS: [RegExp, string][] = [
  [/ (mercadoliv|mercado livre|amazon|shopee|magalu|aliexpress)/, "Compras"],
  [/ (assai|atacadao|carrefour|pao de acucar|zona sul|prezunic|guanabara|hortifruti|supermercado|sams club|cp market)/, "Mercado"],
  [/ (ifood|ifd|rappi)/, "Restaurantes"],
  [/ (uber|99 |metro|posto|shell|ipiranga|estapar|allpark|sem parar)/, "Transporte"],
  [/ (drogasil|raia|pacheco|venancio|drogaria|farmacia)/, "Saúde"],
  [/ (petlove|petz|cobasi|zee now|zee dog|americanpet|casa do vet)/, "Pet"],
  [/ (openai|chatgpt|anthropic|claude|netflix|spotify|youtube|apple com|google|railway|godaddy|github|cloudflare|vercel)/, "Assinaturas e software"],
  [/ (ticketmast|ingresso com|sympla|eventim)/, "Lazer"],
];

export function normalizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function upsertRule(rules: readonly CategoryRule[], rule: CategoryRule): CategoryRule[] {
  return [...rules.filter((existing) => normalizeText(existing.match) !== normalizeText(rule.match)), rule];
}

export function categorize(txn: Txn, rules: readonly CategoryRule[]): string | null {
  const haystack = ` ${normalizeText(`${txn.counterparty ?? ""} ${txn.description}`)} `;
  const rule = rules.find((candidate) => candidate.match === txn.key) ?? rules.find((candidate) => haystack.includes(` ${normalizeText(candidate.match)} `));
  if (rule !== undefined) return rule.category;
  if (isInternal(txn)) return INTERNAL_CATEGORY;
  const known = KNOWN_MERCHANTS.find(([pattern]) => pattern.test(haystack));
  if (known !== undefined) return known[1];
  return txn.category === null ? null : HINT_CATEGORIES[txn.category] ?? null;
}

export function uncategorized(txns: readonly Txn[], limit: number) {
  const rows = txns.filter((txn) => txn.category === null && !isInternal(txn) && (txn.value < 0 || !txn.card));
  return totals(rows, (txn) => txn.counterparty ?? txn.merchant)
    .slice(0, limit)
    .map((group) => ({ ...group, example: rows.find((txn) => (txn.counterparty ?? txn.merchant) === group.name)!.description }));
}

export function monthlyFlow(txns: readonly Txn[]) {
  const months = new Map<string, { spent: number; income: number }>();
  for (const txn of txns) {
    const spending = isSpending(txn);
    const income = incomeValue(txn);
    if (!spending && income === 0) continue;
    const month = months.get(txn.day.slice(0, 7)) ?? { spent: 0, income: 0 };
    if (spending) month.spent -= txn.value;
    month.income += income;
    months.set(txn.day.slice(0, 7), month);
  }
  return [...months]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, flow]) => ({ month, spent: round(flow.spent), income: round(flow.income) }));
}

const csvCell = (value: string | number | null) => {
  const text = value === null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function ledgerCsv(txns: readonly Txn[]): string {
  const header = ["date", "account", "holder", "description", "counterparty", "amount", "category", "installment", "bill_month", "id"];
  const rows = [...txns]
    .sort((a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key))
    .map((txn) =>
      [
        txn.day,
        txn.account,
        txn.holder,
        txn.description,
        txn.counterparty,
        txn.value.toFixed(2),
        txn.category,
        txn.installment === null ? null : `${txn.installment.number}/${txn.installment.total}`,
        txn.billMonth,
        txn.key,
      ]
        .map(csvCell)
        .join(","),
    );
  return `${[header.join(","), ...rows].join("\n")}\n`;
}

function totals(rows: readonly Txn[], keyOf: (txn: Txn) => string) {
  const groups = new Map<string, { total: number; count: number }>();
  for (const txn of rows) {
    const key = keyOf(txn);
    const group = groups.get(key) ?? { total: 0, count: 0 };
    group.total -= txn.value;
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups]
    .map(([name, group]) => ({ name, total: round(group.total), count: group.count }))
    .sort((a, b) => b.total - a.total);
}

export const SPENDING_GROUPS = {
  category: (txn: Txn) => txn.category ?? "Sem categoria",
  counterparty: (txn: Txn) => txn.counterparty ?? txn.merchant,
};

export function spendingIn(txns: readonly Txn[], from: string, to: string, by: keyof typeof SPENDING_GROUPS, name: string): Txn[] {
  return txns.filter((txn) => txn.day >= from && txn.day <= to && isSpending(txn) && SPENDING_GROUPS[by](txn) === name);
}

export function spendSummary(txns: readonly Txn[], from: string, to: string) {
  const inRange = txns.filter((txn) => txn.day >= from && txn.day <= to);
  const spending = inRange.filter(isSpending);
  return {
    from,
    to,
    spent: round(spending.reduce((sum, txn) => sum - txn.value, 0)),
    income: round(inRange.reduce((sum, txn) => sum + incomeValue(txn), 0)),
    byCategory: totals(spending, SPENDING_GROUPS.category),
    topMerchants: totals(spending, SPENDING_GROUPS.counterparty).slice(0, 10),
  };
}

function addMonths(month: string, count: number): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}

export function committedMonths(txns: readonly Txn[]) {
  const latestBill = new Map<string, string>();
  for (const txn of txns) {
    if (!txn.card || txn.billMonth === null) continue;
    if ((latestBill.get(txn.account) ?? "") < txn.billMonth) latestBill.set(txn.account, txn.billMonth);
  }
  const months = new Map<string, number>();
  for (const txn of txns) {
    if (txn.installment === null || !isSpending(txn) || txn.billMonth === null || latestBill.get(txn.account) !== txn.billMonth) continue;
    for (let ahead = 1; ahead <= txn.installment.total - txn.installment.number; ahead += 1) {
      const month = addMonths(txn.billMonth, ahead);
      months.set(month, (months.get(month) ?? 0) - txn.value);
    }
  }
  return [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, total]) => ({ month, total: round(total) }));
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function daysBetween(a: string, b: string): number {
  return Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;
}

export interface RecurringCharge {
  merchant: string;
  account: string;
  amount: number;
  previous: number;
  lastDay: string;
  months: number;
  priceChange: number | null;
  stopped: boolean;
}

export function recurringCharges(txns: readonly Txn[], today: string): RecurringCharge[] {
  const groups = new Map<string, Txn[]>();
  for (const txn of txns) {
    if (!isSpending(txn) || txn.installment !== null || txn.pending) continue;
    groups.set(txn.merchant, [...(groups.get(txn.merchant) ?? []), txn]);
  }
  const found: RecurringCharge[] = [];
  for (const [merchant, rows] of groups) {
    const byMonth = new Map<string, Txn>();
    for (const txn of rows.sort((a, b) => a.day.localeCompare(b.day))) byMonth.set(txn.day.slice(0, 7), txn);
    const monthly = [...byMonth.values()];
    if (monthly.length < 3) continue;
    const amounts = monthly.map((txn) => -txn.value);
    const typical = median(amounts);
    if (amounts.filter((amount) => Math.abs(amount - typical) <= typical * 0.25).length < 3) continue;
    const last = monthly.at(-1)!;
    const previous = -monthly.at(-2)!.value;
    const amount = -last.value;
    const increased = amount > previous * 1.05 && amount - previous > 2;
    found.push({
      merchant,
      account: last.account,
      amount,
      previous,
      lastDay: last.day,
      months: monthly.length,
      priceChange: increased ? round(((amount - previous) / previous) * 100) : null,
      stopped: daysBetween(today, last.day) > 40,
    });
  }
  return found.sort((a, b) => b.amount - a.amount);
}

export function flagCharge(txn: Txn, history: readonly Txn[]): string[] {
  if (!isSpending(txn)) return [];
  const flags: string[] = [];
  const others = history.filter((other) => other.key !== txn.key);
  const amount = -txn.value;
  if (
    txn.installment === null &&
    others.some((other) => other.merchant === txn.merchant && other.value === txn.value && other.installment === null && daysBetween(other.day, txn.day) <= 2)
  ) {
    flags.push("possible duplicate");
  }
  if (!others.some((other) => other.merchant === txn.merchant && other.day < txn.day)) flags.push("first charge from this merchant");
  if (txn.currency !== "BRL") flags.push(`foreign currency ${txn.currency}, IOF applies`);
  const sameCategory = others.filter((other) => isSpending(other) && other.category === txn.category).map((other) => -other.value);
  if (amount >= LARGE_CHARGE || (sameCategory.length >= 5 && amount >= 100 && amount >= 3 * median(sameCategory))) flags.push("unusually large");
  if (txn.installment !== null && txn.installment.number === 1 && txn.installment.total >= MANY_INSTALLMENTS) {
    flags.push(`split into ${txn.installment.total} installments`);
  }
  return flags;
}

export function describeTxn(txn: Txn): string {
  const parts = [
    txn.day,
    txn.account,
    `R$ ${txn.value.toFixed(2)}`,
    txn.description,
    txn.category ?? "Uncategorized",
    txn.installment === null ? null : `parcela ${txn.installment.number}/${txn.installment.total}`,
    txn.pending ? "pending" : null,
  ];
  return parts.filter((part) => part !== null).join(" | ");
}

export const budgetsSchema = z.record(z.string(), z.number().positive());
export type Budgets = z.infer<typeof budgetsSchema>;

export function setBudget(budgets: Budgets, category: string, amount: number | null): Budgets {
  const rest = Object.fromEntries(Object.entries(budgets).filter(([name]) => name !== category));
  return amount === null ? rest : { ...rest, [category]: amount };
}

export function budgetUsage(txns: readonly Txn[], month: string, budgets: Budgets) {
  const spent = new Map(spendSummary(txns, `${month}-01`, `${month}-31`).byCategory.map((row) => [row.name, row.total]));
  return Object.entries(budgets)
    .map(([category, budget]) => ({ category, budget, spent: spent.get(category) ?? 0 }))
    .sort((a, b) => b.spent / b.budget - a.spent / a.budget);
}

export const BUDGET_LEVELS = [0.8, 1] as const;

export function budgetCrossings(txns: readonly Txn[], month: string, budgets: Budgets, alerted: ReadonlySet<string>) {
  return budgetUsage(txns, month, budgets).flatMap((usage) => {
    const level = [...BUDGET_LEVELS].reverse().find((candidate) => usage.spent >= usage.budget * candidate);
    const key = `${month}|${usage.category}|${level}`;
    return level === undefined || alerted.has(key) ? [] : [{ ...usage, key, percent: Math.round((usage.spent / usage.budget) * 100) }];
  });
}

export function projection(txns: readonly Txn[], ahead: number, salary: number | null) {
  const bills = txns.flatMap((txn) => (txn.card && txn.billMonth !== null ? [txn.billMonth] : []));
  const anchor = bills.length > 0 ? bills.reduce((a, b) => (a > b ? a : b)) : (txns[0]?.day.slice(0, 7) ?? null);
  if (anchor === null) return null;
  const baseMonths = [-3, -2, -1].map((offset) => addMonths(anchor, offset));
  const base = baseMonths.map((month) => {
    const rows = txns.filter((txn) => txn.day.startsWith(month));
    return {
      usual: rows.filter((txn) => isSpending(txn) && txn.installment === null).reduce((sum, txn) => sum - txn.value, 0),
      income: rows.reduce((sum, txn) => sum + incomeValue(txn), 0),
    };
  });
  const usual = round(base.reduce((sum, month) => sum + month.usual, 0) / base.length);
  const averageIncome = round(base.reduce((sum, month) => sum + month.income, 0) / base.length);
  const income = salary ?? averageIncome;
  const extra = salary === null ? 0 : round(Math.max(0, averageIncome - salary));
  const committed = new Map(committedMonths(txns).map((row) => [row.month, row.total]));
  return {
    baseFrom: baseMonths[0]!,
    baseTo: baseMonths.at(-1)!,
    salary,
    months: Array.from({ length: ahead }, (_, index) => {
      const month = addMonths(anchor, index + 1);
      const installments = committed.get(month) ?? 0;
      return { month, income, extra, usual, installments, left: round(income - usual - installments) };
    }),
  };
}
