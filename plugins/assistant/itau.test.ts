import { describe, expect, it } from "vitest";
import { budgetCrossings, categorize, ledgerCsv, projection, spendingIn, spendSummary, type Txn } from "./finance.js";
import { parseItauFatura, parseItauStatement } from "./itau.js";
import { nubankCounterparty } from "./statements.js";

const pad = (left: string, right = "") => `${left.padEnd(60)}${right}`;

const FATURA = [
  "                                        L Lançamentos atuais          1.259,90",
  "  Postagem: 04/01/2027",
  "  Vencimento: 10/01/2027                  = Total desta fatura          1.259,90",
  "  Titular     ANA EXEMPLO SILVA",
  "  Cartão      1234.XXXX.XXXX.5678 MASTERCARD BLACK",
  pad("  Pagamentos efetuados", "Lançamentos: compras e saques"),
  pad("  03/12   Pagamento via conta      -900,00", "BRUNO E SILVA (final 4321)"),
  pad("", "20/12   LOJA EXEMPLO 02/05          100,00"),
  pad("  Lançamentos: compras e saques", "        outros SAO PAULO"),
  pad("  ANA E SILVA (final 5678)", "21/12   CANCELAMENTO           -20,00"),
  pad("  28/12   PADARIA BOA              50,00", "        outros SAO PAULO"),
  pad("          restaurante SAO PAULO", "Lançamentos internacionais"),
  pad("  30/12   MERCADO CENTRAL       1.100,00", "02/01   SERVICO ONLINE         27,90"),
  pad("          supermercado RIO", "        SAN FRANCISCO 5,00    USD   5,00"),
  pad("  Compras parceladas - próximas faturas", "Repasse de IOF em R$            2,00"),
  pad("  15/12 LOJA EXEMPLO 03/05      100,00"),
].join("\n");

const RAW = "30/12 MERCADO CENTRAL 1.100,00\n28/12 PADARIA BOA 50,00";

describe("parseItauFatura", () => {
  it("reads both columns, skips payments and future parcelas, and matches the printed total", () => {
    const fatura = parseItauFatura(FATURA, RAW)!;
    expect(fatura.fatura).toEqual({ card: "Itaú 5678", total: 1259.9, dueDate: "2027-01-10", closingDate: "2027-01-04" });
    expect(fatura.parsed).toBe(fatura.expected);
    expect(fatura.txns.map((txn) => [txn.account, txn.holder, txn.day, txn.value, txn.category])).toEqual([
      ["Itaú cartão 5678", "ANA E SILVA", "2026-12-28", -50, "restaurante"],
      ["Itaú cartão 5678", "ANA E SILVA", "2026-12-30", -1100, "supermercado"],
      ["Itaú cartão 4321", "BRUNO E SILVA", "2027-01-04", -100, "outros"],
      ["Itaú cartão 4321", "BRUNO E SILVA", "2026-12-21", 20, "outros"],
      ["Itaú cartão 4321", "BRUNO E SILVA", "2027-01-02", -27.9, null],
      ["Itaú cartão 4321", "BRUNO E SILVA", "2027-01-04", -2, "impostos"],
    ]);
  });

  it("repairs numbers and dates that the PDF split with spaces", () => {
    const broken = FATURA.replace("1.100,00", "1.10 0,00").replace("30/12", "3 0/12").replace("1.259,90", "1.25 9,90");
    const fatura = parseItauFatura(broken, RAW)!;
    expect(fatura.parsed).toBe(1259.9);
    expect(fatura.txns[1]!.description).toBe("MERCADO CENTRAL");
  });
});

const STATEMENT = [
  "                                         ANA EXEMPLO SILVA",
  "                        CPF: 000.000.000-00 agência: 1000 conta: 12345-6",
  "Saldo em conta",
  "R$ 250,00",
  "Extrato conta corrente",
  "Período de visualização: 01/01/2027 até 31/01/2027          Emitido em: 31/01/2027 10:00:00",
  "Data          Lançamentos             Descrição                 Valor (R$)   Saldo (R$)",
  "20/01/2027 PIX ENVIADO             CARLOS DE                  -150,00",
  "                                   OLIVEIRA",
  "20/01/2027                                                                   250,00",
  "10/01/2027 PAGAMENTO DE FATURA     FATURA PAGA                -900,00",
  "05/01/2027 PIX RECEBIDO            EMPRESA EXEMPLO LTDA     1.300,00",
].join("\n");

describe("parseItauStatement", () => {
  it("joins wrapped descriptions, skips balance lines and reads the balance", () => {
    const statement = parseItauStatement(STATEMENT)!;
    expect(statement.account).toEqual({ label: "Itaú conta 3456", card: false, balance: 250, balanceDay: "2027-01-31" });
    expect(statement.txns.map((txn) => [txn.day, txn.value, txn.counterparty, categorize(txn, [])])).toEqual([
      ["2027-01-20", -150, "CARLOS DE OLIVEIRA", null],
      ["2027-01-10", -900, "FATURA PAGA", "Interno"],
      ["2027-01-05", 1300, "EMPRESA EXEMPLO LTDA", null],
    ]);
  });
});

describe("categories", () => {
  it("prefers the user's rules over Itaú's labels and matches whole words", () => {
    const [restaurant] = parseItauFatura(FATURA, RAW)!.txns;
    expect(categorize(restaurant!, [])).toBe("Restaurantes");
    expect(categorize(restaurant!, [{ match: "padaria boa", category: "Café" }])).toBe("Café");
    expect(categorize(restaurant!, [{ match: "padar", category: "Café" }])).toBe("Restaurantes");
  });

  it("lets a rule target one transaction by its key", () => {
    const [restaurant, other] = parseItauFatura(FATURA, RAW)!.txns;
    const rules = [{ match: "padaria boa", category: "Café" }, { match: restaurant!.key, category: "Interno" }];
    expect(categorize(restaurant!, rules)).toBe("Interno");
    expect(categorize(other!, [{ match: restaurant!.key, category: "Interno" }])).not.toBe("Interno");
  });

  it("reads the Pix counterparty from Nubank descriptions", () => {
    expect(nubankCounterparty("Transferência enviada pelo Pix - Carlos de Oliveira - •••.000.000-•• - BANCO")).toBe("Carlos de Oliveira");
    expect(nubankCounterparty("Transferência enviada pelo Pix via Open Banking - Iniciada por: Itaú - ANA SILVA - •••.000.000-••")).toBe("ANA SILVA");
  });

  it("quotes ledger cells that hold commas", () => {
    const [restaurant] = parseItauFatura(FATURA, RAW)!.txns;
    const csv = ledgerCsv([{ ...restaurant!, description: "PADARIA, BOA" }]);
    expect(csv.split("\n")[1]).toContain('"PADARIA, BOA"');
  });
});

describe("income and known merchants", () => {
  it("counts money sent back to an income counterparty against income instead of spending", () => {
    const [base] = parseItauStatement(STATEMENT)!.txns;
    const paid = { ...base!, value: 1000, category: "Renda" };
    const returned = { ...base!, key: "back", value: -400, category: "Renda" };
    const summary = spendSummary([paid, returned], "2027-01-01", "2027-01-31");
    expect([summary.income, summary.spent]).toEqual([600, 0]);
  });

  it("places common stores before Itaú's generic labels", () => {
    const [restaurant] = parseItauFatura(FATURA, RAW)!.txns;
    expect(categorize({ ...restaurant!, description: "ASSAI ATACADISTA LJ150R", category: "outros" }, [])).toBe("Mercado");
    expect(categorize({ ...restaurant!, description: "MERCADO*MERCADOLIV09/10", category: "outros" }, [])).toBe("Compras");
  });
});

describe("spendingIn", () => {
  it("lists the transactions behind each breakdown row, uncategorized included", () => {
    const txns = parseItauFatura(FATURA, RAW)!.txns.map((txn) => ({ ...txn, category: categorize(txn, []) }));
    const summary = spendSummary(txns, "2026-12-01", "2027-01-31");
    for (const row of summary.byCategory) {
      const rows = spendingIn(txns, summary.from, summary.to, "category", row.name);
      expect(rows.reduce((sum, txn) => sum - txn.value, 0)).toBeCloseTo(row.total);
    }
    expect(spendingIn(txns, summary.from, summary.to, "category", "Sem categoria").map((txn) => txn.description)).toEqual(["LOJA EXEMPLO 02/05", "SERVICO ONLINE"]);
  });
});

describe("budgets and projection", () => {
  const txn = (day: string, value: number, extra: Partial<Txn> = {}): Txn => ({
    key: `${day}|${value}|${extra.description ?? ""}`,
    account: "Conta",
    card: false,
    day,
    description: "LOJA",
    merchant: "LOJA",
    value,
    currency: "BRL",
    category: "Mercado",
    pending: false,
    installment: null,
    billMonth: null,
    method: null,
    counterparty: null,
    holder: null,
    ...extra,
  });

  it("alerts once per level when a category crosses 80% and 100% of its budget", () => {
    const budgets = { Mercado: 1000 };
    const at85 = [txn("2026-10-02", -850)];
    const first = budgetCrossings(at85, "2026-10", budgets, new Set());
    expect(first.map((crossing) => crossing.percent)).toEqual([85]);
    const alerted = new Set(first.map((crossing) => crossing.key));
    expect(budgetCrossings(at85, "2026-10", budgets, alerted)).toEqual([]);
    expect(budgetCrossings([...at85, txn("2026-10-20", -200)], "2026-10", budgets, alerted).map((crossing) => crossing.percent)).toEqual([105]);
  });

  it("projects usual spending without parcelas and adds the parcelas still owed", () => {
    const card = { account: "Cartão", card: true, category: "Compras" };
    const txns = [
      txn("2026-08-05", -300),
      txn("2026-09-05", -600),
      txn("2026-10-05", -900),
      txn("2026-10-05", 3000, { category: null }),
      txn("2026-10-10", -100, { ...card, billMonth: "2026-11", description: "TV 02/04", installment: { number: 2, total: 4 } }),
    ];
    const result = projection(txns, 3, null)!;
    expect([result.baseFrom, result.baseTo]).toEqual(["2026-08", "2026-10"]);
    expect(result.months).toEqual([
      { month: "2026-12", income: 1000, extra: 0, usual: 600, installments: 100, left: 300 },
      { month: "2027-01", income: 1000, extra: 0, usual: 600, installments: 100, left: 300 },
      { month: "2027-02", income: 1000, extra: 0, usual: 600, installments: 0, left: 400 },
    ]);
    const withSalary = projection(txns, 1, 800)!;
    expect(withSalary.months).toEqual([{ month: "2026-12", income: 800, extra: 200, usual: 600, installments: 100, left: 100 }]);
  });
});
