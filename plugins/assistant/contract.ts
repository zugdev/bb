import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { dollarSchema, financeHomeSchema, habitProgressSchema, homeEventSchema, reminderSchema, todoSchema } from "./home.js";

export const FINANCE_LOCKED = "Finanças bloqueadas";

const totalRowSchema = z.object({ name: z.string(), total: z.number(), count: z.number() }).strict();

export const financeDashboardSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    spent: z.number(),
    income: z.number(),
    byCategory: z.array(totalRowSchema),
    topMerchants: z.array(totalRowSchema),
    months: z.array(z.object({ month: z.string(), spent: z.number(), income: z.number() }).strict()),
    uncategorized: z.array(totalRowSchema.extend({ example: z.string() })),
    accounts: z.array(z.object({ label: z.string(), balance: z.number().nullable(), balanceDay: z.string().nullable() }).strict()),
    newestDay: z.string().nullable(),
    ledgerPath: z.string(),
    budgets: z.record(z.string(), z.number()),
    projection: z
      .object({
        baseFrom: z.string(),
        baseTo: z.string(),
        salary: z.number().nullable(),
        months: z.array(z.object({ month: z.string(), income: z.number(), extra: z.number(), usual: z.number(), installments: z.number(), left: z.number() }).strict()),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type FinanceDashboard = z.infer<typeof financeDashboardSchema>;

export const assistantRpcContract = defineRpcContract({
  "assistant.thread": {
    input: z.object({}).strict(),
    output: z.object({ threadId: z.string() }).strict(),
  },
  "assistant.badge": {
    tags: () => ["badge"],
    input: z.object({}).strict(),
    output: z.object({ unseen: z.number() }).strict(),
  },
  "assistant.seen": {
    input: z.object({}).strict(),
    output: z.object({ unseen: z.number() }).strict(),
  },
  "assistant.home": {
    tags: () => ["home"],
    input: z.object({}).strict(),
    output: z
      .object({
        todos: z.array(todoSchema),
        habits: z.array(habitProgressSchema),
        reminders: z.array(reminderSchema),
        events: z.array(homeEventSchema),
        dollar: dollarSchema.nullable(),
        news: z.array(z.string()),
        finance: financeHomeSchema.nullable(),
      })
      .strict(),
  },
  "assistant.todoDone": {
    input: z.object({ id: z.string() }).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.todoUpdate": {
    input: z.object({ id: z.string(), title: z.string().min(1), dueAt: z.number().nullable(), notes: z.string() }).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.todoDelete": {
    input: z.object({ id: z.string() }).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.newsRefresh": {
    input: z.object({}).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.habitToggle": {
    input: z.object({ id: z.string(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.reminderDone": {
    input: z.object({ id: z.string() }).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.finance": {
    tags: () => ["finance"],
    input: z.object({ token: z.string(), months: z.number().int().min(1).max(24), end: z.string().regex(/^\d{4}-\d{2}$/).nullable() }).strict(),
    output: financeDashboardSchema,
  },
  "assistant.financeTxns": {
    tags: () => ["finance"],
    input: z
      .object({ token: z.string(), from: z.string(), to: z.string(), by: z.enum(["category", "counterparty"]), name: z.string() })
      .strict(),
    output: z.array(
      z.object({ key: z.string(), day: z.string(), account: z.string(), description: z.string(), value: z.number(), category: z.string().nullable() }).strict(),
    ),
  },
  "assistant.financeLock": {
    tags: () => ["financeLock"],
    input: z.object({}).strict(),
    output: z.object({ hasPin: z.boolean() }).strict(),
  },
  "assistant.financeUnlock": {
    input: z.object({ pin: z.string() }).strict(),
    output: z.object({ token: z.string().nullable(), blockedUntil: z.number().nullable() }).strict(),
  },
  "assistant.financeBudget": {
    input: z.object({ token: z.string(), category: z.string().trim().min(1), amount: z.number().positive().nullable() }).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.financeThread": {
    input: z.object({ token: z.string() }).strict(),
    output: z.object({ threadId: z.string() }).strict(),
  },
  "assistant.financeCsv": {
    input: z.object({ token: z.string() }).strict(),
    output: z.object({ csv: z.string(), fileName: z.string() }).strict(),
  },
  "assistant.financeAsk": {
    input: z.object({ token: z.string() }).strict(),
    output: z.object({ ok: z.literal(true) }).strict(),
  },
  "assistant.check": {
    input: z.object({}).strict(),
    output: z.object({ slack: z.number(), email: z.number() }).strict(),
  },
});
