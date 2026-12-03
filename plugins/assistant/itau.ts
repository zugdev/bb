import { makeTxn, type Fatura, type Txn } from "./finance.js";
import type { Statement } from "./statements.js";

const TXN = /(\d ?\d ?\/ ?\d ?\d)\s+(\S.*?)\s{2,}(-? ?\d(?: ?[\d.])* ?, ?\d ?\d)(?=\s{2,}|\s*$)/g;
const LINE_TXN = /^\s*(\d ?\d ?\/ ?\d ?\d)\s+(\S.*?)\s{2,}(-? ?\d(?: ?[\d.])* ?, ?\d ?\d)(?=\s{2,}|\s*$)/;
const AMOUNT = /-? ?\d(?: ?[\d.])* ?, ?\d ?\d\s*$/;
const SECTIONS: [string, boolean][] = [
  ["lançamentos:comprasesaques", true],
  ["lançamentosinternacionais", true],
  ["pagamentosefetuados", false],
  ["comprasparceladas", false],
  ["encargoscobrados", false],
  ["limitesdecrédito", false],
  ["totaldoslançamentosatuais", false],
];

export function brl(text: string): number {
  return Number(text.replace(/\s/g, "").replace(/\./g, "").replace(",", "."));
}

const SECTION_HEADER = /Lan\s?ç\s?a\s?m\s?e\s?n\s?t\s?o\s?s\s?[:i]|C\s?o\s?m\s?p\s?r\s?a\s?s\s+p\s?a\s?r\s?c|E\s?n\s?c\s?a\s?r\s?g\s?o\s?s\s+c\s?o/g;

const squash = (text: string) => text.replace(/\s+/g, "").toLowerCase();

function dayFromParts(dayMonth: string, closing: string): string {
  const [day, month] = dayMonth.replace(/\s/g, "").split("/");
  const closingYear = Number(closing.slice(0, 4));
  const year = Number(month) > Number(closing.slice(5, 7)) ? closingYear - 1 : closingYear;
  return `${year}-${month}-${day}`;
}

function isoDay(text: string): string {
  const [day, month, year] = text.replace(/\s/g, "").split("/");
  return `${year}-${month}-${day}`;
}

function headerValue(text: string, label: string, pattern: RegExp): string | null {
  for (const line of text.split("\n")) {
    const index = squash(line).indexOf(label);
    if (index === -1) continue;
    const match = pattern.exec(line.replace(/(\d) (?=[\d/,.])|([/,.]) (?=\d)/g, "$1$2"));
    if (match !== null) return match[1]!;
  }
  return null;
}

function columnStrips(page: string): string[] {
  const lines = page.split("\n");
  const offsets = lines.flatMap((line) => [...line.matchAll(TXN)].map((match) => match.index));
  if (offsets.length === 0) return lines;
  for (const line of lines) {
    for (const match of line.matchAll(SECTION_HEADER)) offsets.push(match.index);
  }
  const left = Math.min(...offsets);
  const right = offsets.filter((offset) => offset > left + 30);
  if (right.length === 0) return lines;
  const boundary = Math.min(...right);
  const cuts = lines.map((line) => {
    if (line.length <= boundary) return line.length;
    let cut = boundary;
    while (cut > 0 && line[cut - 1] !== " ") cut -= 1;
    return cut;
  });
  return [...lines.map((line, index) => line.slice(0, cuts[index])), ...lines.map((line, index) => line.slice(cuts[index]))];
}

const CATEGORY_LOWER = /^\s*([a-zà-ú][a-zà-ú ]*?)\s+(?=[A-Z0-9]|$)/;
const CATEGORY_UPPER = /^\s*([A-ZÀ-Ú][A-ZÀ-Ú ]*?) ?\./;

export interface ParsedFatura extends Statement {
  fatura: Fatura;
  expected: number;
  parsed: number;
}

function rawDescriptions(raw: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const match of raw.matchAll(/(\d\d\/\d\d) (\S.*?) (-?[\d.]*\d,\d\d)(?=\s|$)/g)) {
    const key = `${match[1]}|${brl(match[3]!)}`;
    found.set(key, [...(found.get(key) ?? []), match[2]!.trim()]);
  }
  return found;
}

export function parseItauFatura(text: string, raw: string | null = null): ParsedFatura | null {
  if (!squash(text.slice(0, 4000)).includes("lançamentosatuais")) return null;
  const closingText = headerValue(text, "postagem:", /Postagem:\s*(\d\d\/\d\d\/\d{4})/);
  const dueText = headerValue(text, "vencimento:", /Vencimento:\s*(\d\d\/\d\d\/\d{4})/);
  const expectedText = headerValue(text, "lançamentosatuais", /(-?[\d.]+,\d\d)\s*$/);
  const totalText = headerValue(text, "totaldestafatura", /(-?[\d.]+,\d\d)\s*$/);
  if (closingText === null || dueText === null || expectedText === null) return null;
  const closing = isoDay(closingText);
  const titular = headerValue(text, "titular", /Titular\s+(.+?)\s*$/) ?? null;
  const mainCard = text.split("\n").map((line) => /^cartão[\dx.]*(\d{4})/.exec(squash(line))?.[1]).find((digits) => digits !== undefined) ?? "";
  const billMonth = closing.slice(0, 7);
  let holder = titular;
  let card = mainCard;
  let active = false;
  let last: Txn | null = null;
  const txns: Txn[] = [];
  const seen = new Map<string, number>();
  const cleanDescriptions = raw === null ? new Map<string, string[]>() : rawDescriptions(raw);
  const push = (day: string, description: string, amount: number, hint: string | null): Txn => {
    const label = `Itaú cartão ${card}`;
    const base = `${label}|${billMonth}|${day}|${amount}|${description}`;
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    const txn: Txn = { ...makeTxn({ key: `${base}|${occurrence}`, account: label, card: true, day, description, value: -amount, billMonth }), holder, category: hint };
    if (txn.installment !== null && txn.installment.number > 1) txn.day = closing;
    txns.push(txn);
    return txn;
  };
  for (const line of text.split("\f").flatMap(columnStrips)) {
    const squashed = squash(line);
    const section = SECTIONS.find(([marker]) => squashed.includes(marker));
    if (section !== undefined) {
      active = section[1];
      last = null;
      continue;
    }
    const final = /^(.*?)\(\s*final\s*(\d ?\d ?\d ?\d)\s*\)/i.exec(line);
    if (final !== null) {
      if (!squashed.startsWith("lançamentosnocartão")) {
        holder = final[1]!.trim() || holder;
        card = final[2]!.replace(/\s/g, "");
      }
      last = null;
      continue;
    }
    if (!active) continue;
    if (holder === null && /^\s*[A-ZÀ-Ú][A-ZÀ-Ú ]{5,}$/.test(line)) {
      holder = line.trim();
      continue;
    }
    const match = LINE_TXN.exec(line);
    if (match !== null) {
      const amount = brl(match[3]!);
      const clean = cleanDescriptions.get(`${match[1]!.replace(/\s/g, "")}|${amount}`)?.shift();
      last = push(dayFromParts(match[1]!, closing), clean ?? match[2]!.trim(), amount, null);
      continue;
    }
    if (squashed.startsWith("repassedeiof")) {
      const amount = AMOUNT.exec(line);
      if (amount !== null) push(closing, "Repasse de IOF", brl(amount[0]), "impostos");
      last = null;
      continue;
    }
    if (last === null || last.category !== null) continue;
    const category = CATEGORY_LOWER.exec(line) ?? CATEGORY_UPPER.exec(line);
    if (category !== null) last.category = category[1]!.replace(/\s/g, "").toLowerCase();
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    account: { label: `Itaú cartão ${mainCard}`, card: true, balance: null, balanceDay: null },
    txns,
    fatura: { card: `Itaú ${mainCard}`, total: brl(totalText ?? expectedText), dueDate: isoDay(dueText), closingDate: closing },
    expected: brl(expectedText),
    parsed: round(-txns.reduce((sum, txn) => sum + txn.value, 0)),
  };
}

const STATEMENT_LINE = /^(\d\d\/\d\d\/\d{4})\s+(\S.*?)\s{2,}(\S.*?)\s{2,}(-?[\d.]+,\d\d)(?:\s{2,}-?[\d.]+,\d\d)?\s*$/;

export function parseItauStatement(text: string): Statement | null {
  if (!text.includes("Extrato conta corrente")) return null;
  const header = /^\s*(\S.*?)\s*\n\s*CPF:.*?conta:\s*([\d-]+)/m.exec(text);
  if (header === null) return null;
  const holder = header[1]!;
  const label = `Itaú conta ${header[2]!.replace(/\D/g, "").slice(-4)}`;
  const balanceText = /Saldo em conta\s*\n\s*R\$\s*(-?[\d.]+,\d\d)/.exec(text)?.[1] ?? null;
  const issued = /Emitido em:\s*(\d\d\/\d\d\/\d{4})/.exec(text)?.[1] ?? null;
  const txns: Txn[] = [];
  const seen = new Map<string, number>();
  let last: { txn: Txn; column: number } | null = null;
  for (const line of text.split(/\n|\f/)) {
    const match = STATEMENT_LINE.exec(line);
    if (match !== null) {
      const day = isoDay(match[1]!);
      const description = match[3]!.trim();
      const base = `${label}|${day}|${match[4]}|${match[2]!.trim()}|${description}`;
      const occurrence = (seen.get(base) ?? 0) + 1;
      seen.set(base, occurrence);
      const txn: Txn = {
        ...makeTxn({ key: `${base}|${occurrence}`, account: label, card: false, day, description, value: brl(match[4]!), billMonth: null }),
        holder,
        method: match[2]!.trim(),
        counterparty: description,
      };
      txns.push(txn);
      last = { txn, column: line.indexOf(match[3]!, match[1]!.length + match[2]!.length) };
      continue;
    }
    if (/^\d\d\/\d\d\/\d{4}/.test(line) || last === null) {
      last = null;
      continue;
    }
    const indent = line.search(/\S/);
    if (indent !== -1 && Math.abs(indent - last.column) <= 3 && !/\d,\d\d/.test(line)) {
      last.txn.description = `${last.txn.description} ${line.trim()}`;
      last.txn.counterparty = last.txn.description;
      last.txn.merchant = makeTxn({ ...last.txn, description: last.txn.description }).merchant;
    } else last = null;
  }
  return {
    account: { label, card: false, balance: balanceText === null ? null : brl(balanceText), balanceDay: issued === null ? null : isoDay(issued) },
    txns,
  };
}
