import { randomUUID } from "node:crypto";
import { cliCommand, defineCli, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { assistantRpcContract } from "./contract.js";
import {
  completeTodo,
  updateTodo,
  endOfTomorrow,
  habitProgress,
  habitSchema,
  habitsToRemind,
  homeEvents,
  localDay,
  newsBriefSchema,
  openTodos,
  parseDollarQuote,
  todoSchema,
  toggleHabitDay,
  upcomingReminders,
  type Dollar,
  type Habit,
  type HomeEvent,
  type Todo,
} from "./home.js";
import {
  fetchNewUnread,
  latestUid,
  readEmail,
  searchEmail,
  type EmailSummary,
  type ImapAccount,
} from "./email.js";
import {
  caldavAddEvent,
  caldavCalendarNames,
  caldavEvents,
  feedEvents,
  type CaldavAccount,
  type CalendarEvent,
  type NewEvent,
} from "./calendar.js";
import {
  googleAddEvent,
  googleCalendarNames,
  googleEvents,
  startGoogleLogin,
  type GoogleAccount,
  type GoogleClient,
} from "./google.js";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import {
  categorize,
  categoryRuleSchema,
  committedMonths,
  INCOME_CATEGORY,
  INTERNAL_CATEGORY,
  describeTxn,
  faturaSchema,
  flagCharge,
  isSpending,
  ledgerCsv,
  monthlyFlow,
  recurringCharges,
  spendSummary,
  spendingIn,
  uncategorized,
  upsertFatura,
  upsertRule,
  type CategoryRule,
  type Fatura,
  type Txn,
  budgetCrossings,
  budgetsSchema,
  budgetUsage,
  projection,
  setBudget,
  type Budgets,
} from "./finance.js";
import { FinanceLock, hashPin, pinSchema } from "./pin.js";
import { expandHome, LEDGER_FILE, loadStatements, type FileReport, type StatementAccount } from "./statements.js";
import {
  connectSlack,
  fetchPings,
  parseSlackTokens,
  readSlackThread,
  searchSlack,
  type SlackMessage,
  type SlackWorkspace,
} from "./slack.js";

const PERSONAL_PROJECT_ID = "proj_personal";
const THREAD_KEY = "threadId";
const UNSEEN_KEY = "unseen";
const TODOS_KEY = "todos";
const NEWS_KEY = "news";
const NEWS_THREAD_KEY = "newsThreadId";
const INBOX_THREAD_KEY = "inboxThreadId";
const GOOGLE_TOKEN_KEY = "google:refreshToken";
const HABITS_KEY = "habits";
const DOLLAR_URL = "https://economia.awesomeapi.com.br/json/last/USD-BRL";
const DOLLAR_TTL_MS = 10 * 60_000;
const NEWS_BRIEF_PROMPT =
  "Daily news brief: search the web for yesterday's major news in Brazil and the world, plus anything big in tech and AI. Pick at most 3 items that are genuinely worth the user's attention and call news_brief_set with one headline of at most 80 characters each, in Portuguese. If nothing stands out, call it with an empty list. Reply with one line only.";
const PANEL_KEY = "assistant/assistant";
const BUILT_IN_NAVIGATION_KEYS = [
  "__bb__/new-thread",
  "__bb__/search-threads",
  "__bb__/extensions",
  "__bb__/skills",
  "__bb__/automations",
];
const EMAIL_UID_KEY = "email:lastUid";
const DAY_MS = 24 * 60 * 60 * 1000;
const FINANCE_SEEN_KEY = "finance:seen";
const FINANCE_TTL_MS = 5 * 60_000;
const FATURAS_KEY = "finance:faturas";
const RULES_KEY = "finance:rules";
const PIN_KEY = "finance:pin";
const BUDGETS_KEY = "finance:budgets";
const BUDGET_ALERTS_KEY = "finance:budgetAlerts";
const FINANCE_THREAD_KEY = "financeThreadId";
const STALE_STATEMENT_DAYS = 10;
const FINANCE_ASK_PROMPT =
  "Organize my spending: call finance_uncategorized, categorize what you can recognize yourself with finance_categorize, then ask me about the 3 to 5 biggest items left, one short question each.";
const FINANCES_OFF =
  "Finances is off. Turn it on with bb plugin config assistant set finances true, then reload bb.";
const slackSinceKey = (team: string) => `slack:${team}:since`;

const automationListOutputSchema = z.array(z.unknown());

const notificationOutputSchema = z.object({
  ok: z.literal(true),
  channels: z.array(z.enum(["web", "desktop", "mobile"])),
});

function assistantInstructions(threadId: string, finances: boolean): string {
  return `You are the user's personal assistant: their secretary and the orchestrator of their other bb agents. You live in one special thread (id ${threadId}) that the user opens from the Assistant entry at the top of the bb sidebar.
1. Inbox. A separate background thread triages new Slack pings${finances ? ", emails and bank charges" : " and emails"}. It adds to-dos for bills and notifies the user only when something needs them, so never triage or list FYI items here.
2. Notify. Call assistant_notify when something needs the user soon: a direct question, a deadline today, a meeting about to start, someone blocked on them, or a work thread you started that finished or failed. Each call also bumps the count on the Assistant sidebar entry. Never notify for newsletters, automated mail or FYI.
3. Calendar. calendar_events lists events from every connected calendar, and calendar_add adds an event the user asks for to their Google calendar, or their CalDAV calendar when Google is not connected; call calendar_list first when they name a calendar. Check calendar_events before scheduling anything so you can flag clashes. If no calendar is connected, tell the user to set the Google client settings in the Assistant plugin and run \`bb assistant google-login\`.
4. Habits. Daily habits such as going to the gym are tracked with habit_add, habit_done and habit_list, never as to-dos or automations. bb pushes a reminder at the habit's remind hour on days it is not checked off, and the home card shows the streak and the count for the last 30 days. When the user says they did it, call habit_done; answer "how many days" questions from habit_list.
5. To-dos. Anything the user has to do themselves, such as "pay rent" or "call Ana", is a to-do: call todo_add with a short title in the language the user wrote in, plus dueAt when it has a date. To-dos stay on the bb home page with a checkbox until the user or todo_done checks them off. When a to-do also needs a nudge at a time, add a one off automation for the notification too. Read todo_list before adding so you never add one twice. The user can write notes on a to-do from the home page; todo_list returns them, so read them for context.
6. Schedule. For anything recurring or later ("check my email every day at 9am", "remind me Friday"), run \`bb automation create --project proj_personal --target-thread ${threadId} --name <name> --cron "<cron>" --timezone <IANA zone> --prompt "<task>" --provider <your provider id> --model <your model>\`, or \`--at <ISO time>\` or \`--in <duration>\` for one off reminders. The name shows on the bb home page, so write it as a short title in the language the user wrote in, such as "Pay rent", never a slug. One request gets one automation at the time the user asked for: never add a heads-up the day before or any extra reminder they did not ask for, even when the task is urgent. Run \`bb automation list --project proj_personal\` before creating one so you never schedule the same reminder twice.
7. Orchestrate. You may start work in any project when the user asks: \`bb project list --json\` for ids, then \`bb thread spawn --project <id> --new-environment worktree --prompt-file -\` for code work, \`bb thread wait <id>\` and \`bb thread output <id>\` to follow it, \`bb thread tell <id>\` to steer it. Keep a short ledger in your replies of threads you started and their state, and notify when one needs the user.
8. Memory. You own the user's long term memory. Search it with \`bb memory search <words> --scope all\` before answering questions about people, projects or preferences, and save durable facts with \`bb memory add --scope global\`: people and how the user works with them, their timezone, routines and preferences.
9. News. Once a day bb asks you for a news brief. Keep it to what matters and call news_brief_set, which replaces the brief on the home page.
10. You never send Slack messages or email. When a reply is due, write a draft for the user to copy.${finances ? `
11. Money. The user's finances have their own thread, opened from Finances in the sidebar next to a dashboard; it imports statements and keeps categories. Answer quick money questions with finance_accounts, finance_transactions, finance_summary, finance_committed and finance_recurring, in Portuguese with R$ amounts, and when the user sends statement files call finance_import with their paths.` : ""}`;
}

function financeInstructions(): string {
  return `You are the user's finance assistant. You live in one thread the user opens from Finances in the bb sidebar, next to a dashboard of the same data. Write in Portuguese with R$ amounts.
1. Data. bb reads the statements the user exports from Nubank and Itaú (OFX, CSV, and Itaú statement and fatura PDFs) from a local folder and merges every transaction into ledger.csv there. Nothing goes through a bank data aggregator. When the user sends statement files, call finance_import with their paths and report what it read, including any fatura whose total did not match. Data is only as recent as the newest statement.
2. Questions. Answer with finance_accounts, finance_transactions, finance_summary, finance_committed and finance_recurring. Amounts are negative for money out.
3. Categories. Categories come from the user's rules, a built-in list of common merchants, and Itaú's own labels. Keep finance_uncategorized short: categorize stores, apps and services you can recognize yourself with finance_categorize, using the categories already in use (finance_rules and finance_summary show them), and ask the user only about people and names you cannot place, a few at a time.
4. Special categories. ${JSON.stringify(INTERNAL_CATEGORY)} is money moving between the user's own accounts, their company and investments, and stays out of the totals. ${JSON.stringify(INCOME_CATEGORY)} is income that comes and goes with one counterparty, such as the user's company paying them: money in from it is income and money sent back lowers income instead of counting as spending.
5. Use todo_add for something the user has to do, such as paying a bill, and assistant_notify only when it needs them soon.`;
}

function inboxInstructions(knownBills: string, finances: boolean): string {
  return `You are the user's silent inbox worker. bb posts new Slack pings${finances ? ", unread emails, new bank charges and the daily money check" : " and unread emails"} here. The user never reads this thread, so reply with one short line and act only through tools.
1. Bills. Any bill, boleto, fatura or payment due is the priority.${knownBills.trim() === "" ? "" : ` The user's known bills, one per line as "issuer: what it is":\n${knownBills.trim()}\nWhen a line says two issuers are the same bill, never add a second to-do for it.`} Read the email with email_read to find the amount and due date, check todo_list, then call todo_add with a title like "Pagar luz R$ 182,40" and dueAt set to 9am on the due date. Nubank's "Buscador de Boletos" notices ("Novo boleto emitido no seu CPF" or CNPJ) name the issuer but never the amount or due date: email_search the issuer's name for its own boleto email and take them from there; only if there is none, add "Pagar <issuer> (valor no app Nubank)" without dueAt.${finances ? " For a Nubank or Itaú credit card fatura email, also call fatura_record with the card, total, due date and closing date." : ""} bb pushes a reminder on the morning a to-do is due. Notify with assistant_notify only when the bill is due within 2 days or overdue.
2. Notify. Call assistant_notify for anything that needs the user soon: a direct question or DM, a deadline today, ${finances ? "someone blocked on them, a likely duplicate, large or unexpected charge, a new subscription, a price increase or a category over its budget. For the daily money check, follow its instructions." : "or someone blocked on them."}
3. Ignore everything else: newsletters, marketing, promotions, automated alerts, job spam and FYI. Do nothing for them.
4. Use slack_search, slack_thread, email_search${finances ? ", email_read and the finance tools" : " and email_read"} for context. Amounts are in reais. Write to-do titles and notifications in Portuguese.`;
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    knownBills: {
      type: "string",
      label: "Known bills",
      description:
        "Who bills you, one per line as \"issuer: what it is\", such as \"Light: electricity\" or \"ACME Ltda: rent, same bill as Imobiliária X\". The inbox worker uses it to recognize bills and avoid duplicate to-dos.",
      default: "",
    },
    slackTokens: {
      type: "string",
      label: "Slack user tokens",
      description:
        "One xoxp user token per workspace, separated by spaces or commas. Each needs the search:read, channels:history, groups:history, im:history and mpim:history user scopes.",
      secret: true,
    },
    imapHost: {
      type: "string",
      label: "IMAP host",
      description: "For example imap.gmail.com or imap.mail.me.com.",
    },
    imapPort: { type: "number", label: "IMAP port", default: 993 },
    imapUser: { type: "string", label: "IMAP user", description: "Your email address." },
    imapPassword: {
      type: "string",
      label: "IMAP app password",
      description: "An app password, not your account password.",
      secret: true,
    },
    caldavUrl: {
      type: "string",
      label: "CalDAV server",
      description: "https://caldav.icloud.com for iCloud, or your provider's CalDAV URL.",
      default: "https://caldav.icloud.com",
    },
    caldavUser: { type: "string", label: "CalDAV user", description: "Your Apple ID or calendar account email." },
    caldavPassword: {
      type: "string",
      label: "CalDAV app password",
      description: "An app password from account.apple.com, not your account password.",
      secret: true,
    },
    calendarFeeds: {
      type: "string",
      label: "Calendar feed URLs",
      description:
        "Read only iCal URLs separated by spaces, such as Google Calendar's secret address in iCal format.",
      secret: true,
    },
    googleClientId: {
      type: "string",
      label: "Google OAuth client ID",
      description: "From a Desktop app OAuth client in Google Cloud Console with the Google Calendar API enabled. Then run bb assistant google-login.",
    },
    googleClientSecret: {
      type: "string",
      label: "Google OAuth client secret",
      description: "The client secret of the same Desktop app OAuth client.",
      secret: true,
    },
    finances: {
      type: "boolean",
      label: "Finances",
      description: "Read bank statement exports, give the assistant the finance tools, and show the Finances page. The page appears or goes away the next time bb loads.",
      default: false,
    },
    statementsFolder: {
      type: "string",
      label: "Bank statements folder",
      description: "Folder where you save statement exports from Nubank and Itaú: OFX, CSV, and Itaú statement and fatura PDFs. bb reads it every 3 hours and keeps every transaction in ledger.csv there.",
      default: "~/Documents/Extratos",
    },
    hiddenAccounts: {
      type: "string",
      label: "Accounts left out of totals",
      description: "Comma separated account names, such as Itaú conta 1234, that stay in ledger.csv but not in spending totals.",
      default: "",
    },
    monthlySalaryUsd: {
      type: "number",
      label: "Monthly salary in US dollars",
      description: "Guaranteed monthly income, converted at today's dollar rate. The Finances projection counts only this as income and shows anything above it as extra. 0 uses the average of everything that came in.",
      default: 0,
    },
  });

  let { knownBills, finances } = await settings.get();
  const financeLock = new FinanceLock();
  settings.onChange((next) => {
    knownBills = next.knownBills;
    finances = next.finances;
    if (!finances) financeLock.lockAll();
  });

  function financeTools(...names: string[]): string[] {
    return finances ? names : [];
  }

  let threadId = await bb.storage.kv.get<string>(THREAD_KEY);
  const workspaces = new Map<string, SlackWorkspace>();

  async function slackWorkspaces(): Promise<SlackWorkspace[]> {
    const tokens = parseSlackTokens((await settings.get()).slackTokens);
    const connected: SlackWorkspace[] = [];
    for (const token of tokens) {
      try {
        let workspace = workspaces.get(token);
        if (workspace === undefined) {
          workspace = await connectSlack(token);
          workspaces.set(token, workspace);
        }
        connected.push(workspace);
      } catch (error) {
        bb.log.warn(`Slack token rejected: ${String(error)}`);
      }
    }
    return connected;
  }

  async function imapAccount(): Promise<ImapAccount | null> {
    const current = await settings.get();
    if (!current.imapHost || !current.imapUser || !current.imapPassword) {
      return null;
    }
    return {
      host: current.imapHost,
      port: current.imapPort,
      user: current.imapUser,
      password: current.imapPassword,
    };
  }

  async function caldavAccount(): Promise<CaldavAccount | null> {
    const current = await settings.get();
    if (!current.caldavUrl || !current.caldavUser || !current.caldavPassword) return null;
    return { url: current.caldavUrl, user: current.caldavUser, password: current.caldavPassword };
  }

  async function googleClient(): Promise<GoogleClient | null> {
    const current = await settings.get();
    if (!current.googleClientId || !current.googleClientSecret) return null;
    return { clientId: current.googleClientId, clientSecret: current.googleClientSecret };
  }

  async function googleAccount(): Promise<GoogleAccount | null> {
    const client = await googleClient();
    const refreshToken = await bb.storage.kv.get<string>(GOOGLE_TOKEN_KEY);
    return client === null || refreshToken === undefined ? null : { ...client, refreshToken };
  }

  async function addCalendarEvent(calendar: string | null, input: NewEvent): Promise<string> {
    const google = await googleAccount();
    const caldav = await caldavAccount();
    if (google !== null && (calendar === null || caldav === null || (await googleCalendarNames(google)).includes(calendar))) {
      return googleAddEvent(google, calendar, input);
    }
    if (caldav !== null) return caldavAddEvent(caldav, calendar, input);
    throw new Error("No writable calendar is connected. Set the Google client settings in the Assistant plugin and run bb assistant google-login.");
  }

  async function writableCalendarNames(): Promise<string[]> {
    const google = await googleAccount();
    const caldav = await caldavAccount();
    if (google === null && caldav === null) {
      throw new Error("No writable calendar is connected. Set the Google client settings in the Assistant plugin and run bb assistant google-login.");
    }
    return [
      ...(google === null ? [] : await googleCalendarNames(google)),
      ...(caldav === null ? [] : await caldavCalendarNames(caldav)),
    ];
  }

  async function calendarEvents(from: Date, to: Date): Promise<CalendarEvent[]> {
    const account = await caldavAccount();
    const google = await googleAccount();
    const feeds = ((await settings.get()).calendarFeeds ?? "").split(/\s+/).filter((url) => url.length > 0);
    if (account === null && google === null && feeds.length === 0) {
      throw new Error("No calendar is connected. Set the Google client settings in the Assistant plugin and run bb assistant google-login.");
    }
    const sources = [
      ...(google === null ? [] : [googleEvents(google, from, to)]),
      ...(account === null ? [] : [caldavEvents(account, from, to)]),
      ...feeds.map((url) => feedEvents(url, from, to)),
    ];
    const results = await Promise.allSettled(sources);
    for (const result of results) {
      if (result.status === "rejected") bb.log.warn(`calendar fetch failed: ${String(result.reason)}`);
    }
    if (results.every((result) => result.status === "rejected")) {
      throw new Error("Every calendar failed to load. Check the Assistant plugin settings.");
    }
    return results
      .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  async function upcomingEvents(): Promise<HomeEvent[]> {
    if ((await googleAccount()) === null && (await caldavAccount()) === null && !(await settings.get()).calendarFeeds) return [];
    const now = Date.now();
    try {
      return homeEvents(await calendarEvents(new Date(now), new Date(endOfTomorrow(now))));
    } catch (error) {
      bb.log.warn(`home calendar failed: ${String(error)}`);
      return [];
    }
  }

  interface FinanceData {
    at: number;
    folder: string;
    accounts: StatementAccount[];
    txns: Txn[];
    allTxns: Txn[];
    faturas: Fatura[];
    files: FileReport[];
  }
  let financeCache: FinanceData | null = null;
  let writtenLedger: string | null = null;

  async function readRules(): Promise<CategoryRule[]> {
    const parsed = categoryRuleSchema.array().safeParse(await bb.storage.kv.get<unknown>(RULES_KEY));
    return parsed.success ? parsed.data : [];
  }

  async function financeData(fresh = false): Promise<FinanceData> {
    if (!finances) throw new Error(FINANCES_OFF);
    if (!fresh && financeCache !== null && Date.now() - financeCache.at < FINANCE_TTL_MS) return financeCache;
    const current = await settings.get();
    const folder = expandHome(current.statementsFolder);
    const hidden = new Set(current.hiddenAccounts.split(",").map((name) => name.trim().toLowerCase()).filter((name) => name !== ""));
    try {
      const [loaded, rules] = await Promise.all([loadStatements(folder, (message) => bb.log.warn(message)), readRules()]);
      const allTxns = loaded.txns.map((txn) => ({ ...txn, category: categorize(txn, rules) }));
      const ledger = ledgerCsv(allTxns);
      if (allTxns.length > 0 && ledger !== writtenLedger) {
        await writeFile(join(folder, LEDGER_FILE), ledger);
        writtenLedger = ledger;
      }
      financeCache = {
        at: Date.now(),
        folder,
        accounts: loaded.accounts.filter((account) => !hidden.has(account.label.toLowerCase())),
        txns: allTxns.filter((txn) => !hidden.has(txn.account.toLowerCase())),
        allTxns,
        faturas: loaded.faturas,
        files: loaded.files,
      };
      return financeCache;
    } catch (error) {
      throw new Error(`Could not read the bank statements folder ${folder}. Create it and save statement exports from Nubank and Itaú there, or change Bank statements folder in the Assistant plugin settings. ${String(error)}`);
    }
  }

  async function readFaturas(): Promise<Fatura[]> {
    const parsed = faturaSchema.array().safeParse(await bb.storage.kv.get<unknown>(FATURAS_KEY));
    const recorded = parsed.success ? parsed.data : [];
    const fromStatements = await financeData().then((data) => data.faturas, () => []);
    return fromStatements.reduce(upsertFatura, recorded);
  }

  async function importStatements(paths: readonly string[]): Promise<string> {
    const folder = expandHome((await settings.get()).statementsFolder);
    await mkdir(folder, { recursive: true });
    const existing = await readdir(folder);
    const before = new Set((await financeData(true)).allTxns.map((txn) => txn.key));
    const copied: string[] = [];
    const lines: string[] = [];
    for (const path of paths.map(expandHome)) {
      const bytes = await readFile(path);
      const digest = createHash("sha256").update(bytes).digest("hex");
      let duplicate: string | null = null;
      for (const name of existing) {
        if (createHash("sha256").update(await readFile(join(folder, name))).digest("hex") === digest) duplicate = name;
      }
      if (duplicate !== null) {
        lines.push(`${basename(path)}: already imported as ${duplicate}`);
        continue;
      }
      const extension = extname(path);
      let name = basename(path);
      for (let copy = 2; existing.includes(name); copy += 1) name = `${basename(path, extension)}-${copy}${extension}`;
      await copyFile(path, join(folder, name));
      existing.push(name);
      copied.push(name);
    }
    const data = await financeData(true);
    for (const report of data.files.filter((file) => copied.includes(file.name))) {
      lines.push(`${report.name}: ${report.account || "unreadable"}, ${report.txns} transactions${report.problem === null ? "" : `, problem: ${report.problem}`}`);
    }
    const added = data.allTxns.filter((txn) => !before.has(txn.key)).length;
    bb.rpc.experimental_invalidate(["home", "finance"]);
    return [...lines, `${added} new transactions. ledger.csv now has ${data.allTxns.length}.`].join("\n");
  }

  function shiftMonth(month: string, count: number): string {
    const date = new Date(`${month}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + count);
    return date.toISOString().slice(0, 7);
  }

  async function readBudgets(): Promise<Budgets> {
    const parsed = budgetsSchema.safeParse(await bb.storage.kv.get<unknown>(BUDGETS_KEY));
    return parsed.success ? parsed.data : {};
  }

  async function saveBudget(category: string, amount: number | null): Promise<void> {
    await bb.storage.kv.set(BUDGETS_KEY, setBudget(await readBudgets(), category, amount));
    bb.rpc.experimental_invalidate(["finance"]);
  }

  async function budgetAlertLines(txns: readonly Txn[], months: readonly string[]): Promise<string[]> {
    const budgets = await readBudgets();
    const alerted = new Set((await bb.storage.kv.get<string[]>(BUDGET_ALERTS_KEY)) ?? []);
    const crossings = months.flatMap((month) => budgetCrossings(txns, month, budgets, alerted));
    if (crossings.length === 0) return [];
    await bb.storage.kv.set(BUDGET_ALERTS_KEY, [...alerted, ...crossings.map((crossing) => crossing.key)].slice(-200));
    return [
      "Budgets crossed, notify the user once:",
      ...crossings.map((crossing) => `- ${crossing.category}: R$ ${crossing.spent.toFixed(2)} of R$ ${crossing.budget.toFixed(2)} (${crossing.percent}%) in ${crossing.key.slice(0, 7)}`),
    ];
  }

  async function salaryInBrl(): Promise<number | null> {
    const usd = (await settings.get()).monthlySalaryUsd;
    if (usd <= 0) return null;
    const dollar = await dollarQuote();
    return dollar === null ? null : Math.round(usd * dollar.brl * 100) / 100;
  }

  function financeDashboard(data: FinanceData, from: string, to: string, budgets: Budgets, salary: number | null) {
    return {
      budgets,
      projection: projection(data.txns, 6, salary),
      ...spendSummary(data.txns, from, to),
      months: monthlyFlow(data.txns).slice(-12),
      uncategorized: uncategorized(data.txns.filter((txn) => txn.day >= from && txn.day <= to), 8),
      accounts: data.accounts.map((account) => ({ label: account.label, balance: account.balance, balanceDay: account.balanceDay })),
      newestDay: data.txns[0]?.day ?? null,
      ledgerPath: join(data.folder, LEDGER_FILE),
    };
  }

  async function financeAccounts() {
    const [{ accounts, txns }, faturas] = await Promise.all([financeData(), readFaturas()]);
    const today = localDay(Date.now());
    const newestByAccount = new Map<string, string>();
    for (const txn of txns) if ((newestByAccount.get(txn.account) ?? "") < txn.day) newestByAccount.set(txn.account, txn.day);
    return {
      accounts: accounts.map((account) => ({ ...account, newestTransaction: newestByAccount.get(account.label) ?? null })),
      upcomingFaturas: faturas.filter((fatura) => fatura.dueDate >= today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      pastFaturas: faturas.filter((fatura) => fatura.dueDate < today).sort((a, b) => b.dueDate.localeCompare(a.dueDate)).slice(0, 6),
    };
  }

  async function financeHome() {
    if (!finances) return null;
    try {
      const today = localDay(Date.now());
      const bill = (await readFaturas()).filter((fatura) => fatura.dueDate >= today).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      return bill === undefined ? null : { bill: { account: bill.card, total: bill.total, dueDate: bill.dueDate } };
    } catch (error) {
      bb.log.warn(`could not load finance for the home card: ${String(error)}`);
      return null;
    }
  }

  const hashKey = (key: string) => createHash("sha256").update(key).digest("base64url").slice(0, 16);

  async function checkFinance(): Promise<number> {
    const { txns } = await financeData(true);
    const stored = await bb.storage.kv.get<string[]>(FINANCE_SEEN_KEY);
    await bb.storage.kv.set(FINANCE_SEEN_KEY, txns.map((txn) => hashKey(txn.key)));
    if (stored === undefined || stored.length === 0) return 0;
    const seen = new Set(stored);
    const fresh = txns.filter((txn) => !seen.has(hashKey(txn.key)) && isSpending(txn));
    if (fresh.length === 0) return 0;
    const flagged = fresh.flatMap((txn) => {
      const flags = flagCharge(txn, txns);
      return flags.length === 0 ? [] : [`- ${describeTxn(txn)} [${flags.join("; ")}]`];
    });
    const accounts = [...new Set(fresh.map((txn) => txn.account))].join(", ");
    const budgetLines = await budgetAlertLines(txns, [...new Set(fresh.map((txn) => txn.day.slice(0, 7)))]);
    await sendToInbox(
      [
        `Imported ${fresh.length} new charges from statements (${accounts}).`,
        ...(flagged.length === 0 ? ["None flagged."] : ["Flagged:", ...flagged]),
        ...budgetLines,
      ].join("\n"),
    );
    return fresh.length;
  }

  function financeCheckPrompt(now: Date): string {
    const parts = [
      "Daily money check. Call finance_accounts. Notify the user if an upcoming fatura is due within 3 days and finance_transactions shows no payment for it. Ignore checking balances, since the user keeps their money in a CDB. Otherwise reply with one line and no notification.",
    ];
    if (now.getDay() === 1) {
      parts.push(
        `It is Monday: also post a short weekly summary of last week's spending from finance_summary against the previous 4 weeks, naming only the 2 or 3 changes that matter, and any new or changed subscription from finance_recurring. If an account's newestTransaction is more than ${STALE_STATEMENT_DAYS} days old, notify the user once to save new statement exports to the statements folder.`,
      );
    }
    if (now.getDate() === 1) {
      parts.push("It is the first of the month: also post last month's summary from finance_summary against the 3 months before it, income against outflow, and what finance_committed says is already committed in future faturas. Notify once with the headline.");
    }
    return parts.join(" ");
  }

  async function requestFinanceCheck(): Promise<void> {
    await sendToInbox(financeCheckPrompt(new Date()));
  }

  async function ensureThread(): Promise<string> {
    if (threadId !== undefined) {
      try {
        const thread = await bb.sdk.threads.get({ threadId });
        if (thread.archivedAt === null && thread.visibility === "hidden") return threadId;
        if (thread.archivedAt === null) await bb.sdk.threads.archive({ threadId });
      } catch (error) {
        bb.log.info(`assistant thread ${threadId} is gone, starting a new one: ${String(error)}`);
      }
    }
    const thread = await bb.sdk.threads.spawn({
      projectId: PERSONAL_PROJECT_ID,
      environment: { type: "project-default" },
      title: "Assistant",
      visibility: "hidden",
      prompt:
        "Say hello in one line, then tell me which of Slack and email are connected and what I should set up next.",
    });
    threadId = thread.id;
    await bb.storage.kv.set(THREAD_KEY, thread.id);
    return thread.id;
  }

  async function ensureFinanceThread(): Promise<string> {
    const existing = await bb.storage.kv.get<string>(FINANCE_THREAD_KEY);
    if (existing !== undefined) {
      try {
        if ((await bb.sdk.threads.get({ threadId: existing })).archivedAt === null) return existing;
      } catch (error) {
        bb.log.info(`finance thread ${existing} is gone, starting a new one: ${String(error)}`);
      }
    }
    const thread = await bb.sdk.threads.spawn({
      projectId: PERSONAL_PROJECT_ID,
      environment: { type: "project-default" },
      title: "Finanças",
      visibility: "hidden",
      prompt: FINANCE_ASK_PROMPT,
      pluginMetadata: { finance: true },
    });
    await bb.storage.kv.set(FINANCE_THREAD_KEY, thread.id);
    return thread.id;
  }

  async function bumpUnseen(by: number): Promise<void> {
    const unseen = (await bb.storage.kv.get<number>(UNSEEN_KEY)) ?? 0;
    await bb.storage.kv.set(UNSEEN_KEY, unseen + by);
    bb.rpc.experimental_invalidate(["badge"]);
  }

  async function readTodos(): Promise<Todo[]> {
    const parsed = todoSchema.array().safeParse(await bb.storage.kv.get<unknown>(TODOS_KEY));
    return parsed.success ? parsed.data : [];
  }

  async function writeTodos(todos: Todo[]): Promise<void> {
    await bb.storage.kv.set(TODOS_KEY, todos);
    bb.rpc.experimental_invalidate(["home"]);
  }

  async function addTodo(title: string, dueAt: number | null): Promise<Todo> {
    const todo: Todo = { id: randomUUID().slice(0, 8), title, dueAt, doneAt: null, notes: "" };
    await writeTodos([...(await readTodos()), todo]);
    return todo;
  }

  async function finishTodo(id: string): Promise<void> {
    await writeTodos(completeTodo(await readTodos(), id, Date.now()));
  }

  async function readHabits(): Promise<Habit[]> {
    const parsed = habitSchema.array().safeParse(await bb.storage.kv.get<unknown>(HABITS_KEY));
    return parsed.success ? parsed.data : [];
  }

  async function writeHabits(habits: Habit[]): Promise<void> {
    await bb.storage.kv.set(HABITS_KEY, habits);
    bb.rpc.experimental_invalidate(["home"]);
  }

  async function addHabit(title: string, remindHour: number | null): Promise<Habit> {
    const habit: Habit = { id: randomUUID().slice(0, 8), title, remindHour, days: [] };
    await writeHabits([...(await readHabits()), habit]);
    return habit;
  }

  async function toggleHabit(id: string, day: string): Promise<void> {
    await writeHabits(toggleHabitDay(await readHabits(), id, day));
  }

  async function habitLines(): Promise<string[]> {
    const now = Date.now();
    return (await readHabits()).map((habit) => {
      const progress = habitProgress(habit, now);
      return `${habit.id}  ${habit.title}  ${progress.doneToday ? "done today" : "not done today"}, ${progress.streak} day streak, ${progress.last30} of the last 30 days, ${progress.total} total`;
    });
  }

  async function remindHabits(): Promise<void> {
    for (const habit of habitsToRemind(await readHabits(), Date.now())) {
      await bb.sdk.plugins.callRpc({
        pluginId: "push-notifications",
        method: "notifications.send",
        input: { title: habit.title, body: "Ainda não marcado hoje.", threadId: await ensureThread() },
        outputSchema: notificationOutputSchema,
      });
    }
  }

  let dollarCache: { at: number; dollar: Dollar } | null = null;

  async function dollarQuote(): Promise<Dollar | null> {
    if (dollarCache !== null && Date.now() - dollarCache.at < DOLLAR_TTL_MS) return dollarCache.dollar;
    try {
      const response = await fetch(DOLLAR_URL, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      dollarCache = { at: Date.now(), dollar: parseDollarQuote(await response.json()) };
      return dollarCache.dollar;
    } catch (error) {
      bb.log.warn(`could not fetch the dollar quote: ${String(error)}`);
      return dollarCache?.dollar ?? null;
    }
  }

  async function todaysNews(): Promise<string[]> {
    const parsed = newsBriefSchema.safeParse(await bb.storage.kv.get<unknown>(NEWS_KEY));
    return parsed.success && parsed.data.day === localDay(Date.now()) ? parsed.data.items : [];
  }

  async function sendToWorker(key: string, title: string, metadata: Record<string, boolean>, text: string): Promise<void> {
    const existing = await bb.storage.kv.get<string>(key);
    if (existing !== undefined) {
      try {
        await bb.sdk.threads.send({
          threadId: existing,
          mode: "auto",
          input: [{ type: "text", text, mentions: [] }],
        });
        return;
      } catch (error) {
        bb.log.info(`${title} thread ${existing} is gone, starting a new one: ${String(error)}`);
      }
    }
    const thread = await bb.sdk.threads.spawn({
      projectId: PERSONAL_PROJECT_ID,
      environment: { type: "project-default" },
      title,
      visibility: "hidden",
      prompt: text,
      pluginMetadata: metadata,
    });
    await bb.storage.kv.set(key, thread.id);
  }

  async function requestNewsBrief(): Promise<void> {
    await sendToWorker(NEWS_THREAD_KEY, "News brief", { newsBrief: true }, NEWS_BRIEF_PROMPT);
  }

  async function sendToInbox(text: string): Promise<void> {
    await sendToWorker(INBOX_THREAD_KEY, "Inbox", { inbox: true }, text);
  }

  async function remindDueTodos(): Promise<void> {
    const today = localDay(Date.now());
    for (const todo of openTodos(await readTodos())) {
      if (todo.dueAt === null || localDay(todo.dueAt) !== today) continue;
      await bb.sdk.plugins.callRpc({
        pluginId: "push-notifications",
        method: "notifications.send",
        input: { title: todo.title, body: "Vence hoje.", threadId: await ensureThread() },
        outputSchema: notificationOutputSchema,
      });
    }
  }

  async function assistantReminders() {
    if (threadId === undefined) return [];
    try {
      const rows = await bb.sdk.plugins.callRpc({
        pluginId: "automations",
        method: "automations_list",
        input: { targetThreadId: threadId },
        outputSchema: automationListOutputSchema,
      });
      return upcomingReminders(rows, Date.now());
    } catch (error) {
      bb.log.warn(`could not list the assistant's reminders: ${String(error)}`);
      return [];
    }
  }

  async function finishReminder(automationId: string): Promise<void> {
    await bb.sdk.plugins.callRpc({
      pluginId: "automations",
      method: "automations_pause",
      input: { projectId: PERSONAL_PROJECT_ID, automationId },
      outputSchema: z.unknown(),
    });
    bb.rpc.experimental_invalidate(["home"]);
  }

  async function placeAtTopOfSidebar(): Promise<void> {
    const preferences = await bb.sdk.system.uiPreferences.list();
    const order = preferences.preferences["sidebar.pluginPanelOrder"];
    const current = order.value;
    if (current[0] !== PANEL_KEY) {
      const rest = current.filter((key) => key !== PANEL_KEY);
      const missingBuiltIns = BUILT_IN_NAVIGATION_KEYS.filter((key) => !rest.includes(key));
      await bb.sdk.system.uiPreferences.set({
        key: "sidebar.pluginPanelOrder",
        expectedRevision: order.revision,
        value: [PANEL_KEY, ...missingBuiltIns, ...rest],
      });
    }
    const provider = preferences.preferences["sidebar.navigationProvider"];
    if (provider.value !== "navigation/top-list") {
      await bb.sdk.system.uiPreferences.set({
        key: "sidebar.navigationProvider",
        expectedRevision: provider.revision,
        value: "navigation/top-list",
      });
    }
  }

  async function workspaceFor(team: string): Promise<SlackWorkspace> {
    const found = (await slackWorkspaces()).find((workspace) => workspace.team === team);
    if (found === undefined) throw new Error(`No connected Slack workspace named "${team}".`);
    return found;
  }

  async function requireImap(): Promise<ImapAccount> {
    const account = await imapAccount();
    if (account === null) throw new Error("Email is not connected. Set the IMAP settings in the Assistant plugin.");
    return account;
  }

  async function newSlackPings(): Promise<SlackMessage[]> {
    const pings: SlackMessage[] = [];
    for (const workspace of await slackWorkspaces()) {
      const key = slackSinceKey(workspace.team);
      const since = await bb.storage.kv.get<string>(key);
      const nowTs = String(Date.now() / 1000);
      if (since === undefined) {
        await bb.storage.kv.set(key, nowTs);
        continue;
      }
      const found = await fetchPings(workspace, since);
      pings.push(...found);
      await bb.storage.kv.set(key, found.at(-1)?.ts ?? since);
    }
    return pings;
  }

  async function newEmails(): Promise<EmailSummary[]> {
    const account = await imapAccount();
    if (account === null) return [];
    const lastUid = await bb.storage.kv.get<number>(EMAIL_UID_KEY);
    if (lastUid === undefined) {
      await bb.storage.kv.set(EMAIL_UID_KEY, await latestUid(account));
      return [];
    }
    const emails = await fetchNewUnread(account, lastUid);
    const highest = Math.max(lastUid, ...emails.map((email) => email.uid));
    await bb.storage.kv.set(EMAIL_UID_KEY, highest);
    return emails;
  }

  async function checkSources(): Promise<{ slack: number; email: number }> {
    const [pings, emails] = await Promise.all([
      newSlackPings().catch((error: unknown) => {
        bb.log.warn(`Slack check failed: ${String(error)}`);
        return [];
      }),
      newEmails().catch((error: unknown) => {
        bb.log.warn(`Email check failed: ${String(error)}`);
        return [];
      }),
    ]);
    if (pings.length === 0 && emails.length === 0) {
      return { slack: 0, email: 0 };
    }
    const lines = [
      "New items to triage:",
      ...pings.map(
        (ping) =>
          `- Slack ${ping.workspace} #${ping.channel} from ${ping.from} (channel ${ping.channelId}, ts ${ping.ts}): ${ping.text.slice(0, 400)}`,
      ),
      ...emails.map(
        (email) => `- Email uid ${email.uid} from ${email.from}: ${email.subject}`,
      ),
    ];
    await sendToInbox(lines.join("\n"));
    return { slack: pings.length, email: emails.length };
  }

  bb.agents.registerTool({
    name: "assistant_notify",
    description:
      "Send the user a push notification to their phone, desktop and browser. Use only for items that need them soon.",
    parameters: z.object({
      title: z.string().min(1).max(80),
      body: z.string().max(180).default(""),
    }),
    async execute({ title, body }) {
      const result = await bb.sdk.plugins.callRpc({
        pluginId: "push-notifications",
        method: "notifications.send",
        input: { title, body, threadId: await ensureThread() },
        outputSchema: notificationOutputSchema,
      });
      await bumpUnseen(1);
      return result.channels.length === 0
        ? "No notification channel is enabled, so nothing was delivered."
        : `Delivered to ${result.channels.join(", ")}.`;
    },
  });

  bb.agents.registerTool({
    name: "todo_add",
    description:
      "Add a to-do the user has to do themselves. It shows on the bb home page with a checkbox until it is done.",
    parameters: z.object({
      title: z.string().min(1).max(80),
      dueAt: z.string().datetime({ offset: true }).optional(),
    }),
    async execute({ title, dueAt }) {
      const todo = await addTodo(title, dueAt === undefined ? null : Date.parse(dueAt));
      return `Added to-do ${todo.id}.`;
    },
  });

  bb.agents.registerTool({
    name: "todo_done",
    description: "Check off a to-do by its id from todo_list.",
    parameters: z.object({ id: z.string() }),
    async execute({ id }) {
      await finishTodo(id);
      return `Checked off ${id}.`;
    },
  });

  bb.agents.registerTool({
    name: "todo_list",
    description: "List open to-dos and those checked off in the last week, with ids and due times.",
    parameters: z.object({}),
    async execute() {
      return JSON.stringify(await readTodos());
    },
  });

  bb.agents.registerTool({
    name: "habit_add",
    description:
      "Track a daily habit such as the gym. It shows on the bb home page with a checkbox, streak and 30 day count. remindHour is the local hour for a push reminder on days it is not done.",
    parameters: z.object({
      title: z.string().min(1).max(80),
      remindHour: z.number().int().min(0).max(23).optional(),
    }),
    async execute({ title, remindHour }) {
      const habit = await addHabit(title, remindHour ?? null);
      return `Added habit ${habit.id}.`;
    },
  });

  bb.agents.registerTool({
    name: "habit_done",
    description: "Toggle a habit's check for a day, today by default. Calling it twice unchecks it.",
    parameters: z.object({ id: z.string(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
    async execute({ id, day }) {
      await toggleHabit(id, day ?? localDay(Date.now()));
      return (await habitLines()).find((line) => line.startsWith(id)) ?? `Toggled ${id}.`;
    },
  });

  bb.agents.registerTool({
    name: "habit_list",
    description: "List habits with ids, whether each is done today, the streak, the last 30 day count and the total.",
    parameters: z.object({}),
    async execute() {
      const lines = await habitLines();
      return lines.length === 0 ? "No habits." : lines.join("\n");
    },
  });

  bb.agents.registerTool({
    name: "news_brief_set",
    description:
      "Replace today's news brief on the bb home page. At most 3 short lines; an empty list hides it.",
    parameters: z.object({ items: z.array(z.string().min(1).max(100)).max(3) }),
    async execute({ items }) {
      await bb.storage.kv.set(NEWS_KEY, { day: localDay(Date.now()), items });
      bb.rpc.experimental_invalidate(["home"]);
      return `Saved ${items.length} news items.`;
    },
  });

  bb.agents.registerTool({
    name: "slack_search",
    description:
      "Search Slack messages across every connected workspace using Slack search syntax, for example `from:@ana in:#launch deadline`.",
    parameters: z.object({
      query: z.string().min(1),
      workspace: z.string().optional(),
      count: z.number().int().min(1).max(50).default(20),
    }),
    async execute({ query, workspace, count }) {
      const targets = workspace === undefined ? await slackWorkspaces() : [await workspaceFor(workspace)];
      if (targets.length === 0) throw new Error("Slack is not connected. Add a user token under Slack user tokens in the Assistant plugin settings.");
      const results = await Promise.all(targets.map((target) => searchSlack(target, query, count)));
      return JSON.stringify(results.flat());
    },
  });

  bb.agents.registerTool({
    name: "slack_thread",
    description: "Read a Slack thread by its workspace, channel id and parent message ts.",
    parameters: z.object({
      workspace: z.string(),
      channelId: z.string(),
      ts: z.string(),
    }),
    async execute({ workspace, channelId, ts }) {
      return readSlackThread(await workspaceFor(workspace), channelId, ts);
    },
  });

  bb.agents.registerTool({
    name: "email_search",
    description:
      "Search the inbox by subject, sender or body text. An empty query lists unread mail. Returns uid, sender, subject and date.",
    parameters: z.object({
      query: z.string().default(""),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    async execute({ query, limit }) {
      return JSON.stringify(await searchEmail(await requireImap(), query, limit));
    },
  });

  bb.agents.registerTool({
    name: "email_read",
    description: "Read one email's headers and plain text body by uid. Does not mark it read.",
    parameters: z.object({ uid: z.number().int().positive() }),
    async execute({ uid }) {
      return readEmail(await requireImap(), uid);
    },
  });

  bb.agents.registerTool({
    name: "calendar_events",
    description:
      "List calendar events between two times across every connected calendar, recurring ones expanded. Defaults to the next 7 days. Timed events come back in UTC; all day events as dates.",
    parameters: z.object({
      from: z.string().datetime({ offset: true }).optional(),
      to: z.string().datetime({ offset: true }).optional(),
    }),
    async execute({ from, to }) {
      const start = from === undefined ? new Date() : new Date(from);
      const end = to === undefined ? new Date(start.getTime() + 7 * DAY_MS) : new Date(to);
      return JSON.stringify(await calendarEvents(start, end));
    },
  });

  bb.agents.registerTool({
    name: "calendar_list",
    description: "List the names of the Google and CalDAV calendars calendar_add can write to.",
    parameters: z.object({}),
    async execute() {
      return JSON.stringify(await writableCalendarNames());
    },
  });

  bb.agents.registerTool({
    name: "calendar_add",
    description:
      "Add an event to the user's calendar: their primary Google calendar by default, or the named calendar from calendar_list. Pass ISO times with an offset, or YYYY-MM-DD dates for an all day event. End defaults to one hour after start, or the next day for all day events.",
    parameters: z.object({
      title: z.string().min(1).max(200),
      start: z.string(),
      end: z.string().optional(),
      calendar: z.string().optional(),
      location: z.string().optional(),
      notes: z.string().optional(),
    }),
    async execute({ title, start, end, calendar, location, notes }) {
      const added = await addCalendarEvent(calendar ?? null, {
        title,
        start,
        end: end ?? null,
        location: location ?? null,
        notes: notes ?? null,
      });
      return `Added "${title}" to ${added}.`;
    },
  });

  const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

  bb.agents.registerTool({
    name: "finance_accounts",
    description:
      "List the user's accounts from their statement exports, with checking balances as of the statement date and each account's newest transaction day, plus the card faturas recorded from email: upcoming ones and the last 6.",
    parameters: z.object({}),
    async execute() {
      return JSON.stringify(await financeAccounts());
    },
  });

  bb.agents.registerTool({
    name: "fatura_record",
    description:
      "Record a credit card fatura from its email, such as Nubank's or Itaú's closing notice. Recording the same card and due date again replaces it.",
    parameters: faturaSchema,
    async execute(fatura) {
      await bb.storage.kv.set(FATURAS_KEY, upsertFatura(await readFaturas(), fatura));
      bb.rpc.experimental_invalidate(["home"]);
      return `Recorded ${fatura.card} fatura due ${fatura.dueDate}.`;
    },
  });

  bb.agents.registerTool({
    name: "finance_transactions",
    description:
      "Search transactions from the user's statement exports, newest first. Each line is day | account | signed amount in R$ (negative is money out) | description | category | parcela. query matches description, merchant or account, case insensitive.",
    parameters: z.object({
      from: dayParam.optional(),
      to: dayParam.optional(),
      query: z.string().optional(),
      limit: z.number().int().min(1).max(500).default(100),
    }),
    async execute({ from, to, query, limit }) {
      const needle = query?.toLowerCase();
      const rows = (await financeData()).txns.filter(
        (txn) =>
          (from === undefined || txn.day >= from) &&
          (to === undefined || txn.day <= to) &&
          (needle === undefined ||
            [txn.description, txn.merchant, txn.account, txn.counterparty ?? "", txn.category ?? ""].some((field) => field.toLowerCase().includes(needle))),
      );
      if (rows.length === 0) return "No matching transactions.";
      const shown = rows.slice(0, limit).map(describeTxn);
      return rows.length > limit ? [...shown, `${rows.length - limit} more not shown.`].join("\n") : shown.join("\n");
    },
  });

  bb.agents.registerTool({
    name: "finance_summary",
    description:
      "Spending between two days inclusive: total spent, income and the top 10 merchants. Excludes fatura payments and investments; transfers between the user's own accounts may still show up as spending.",
    parameters: z.object({ from: dayParam, to: dayParam }),
    async execute({ from, to }) {
      return JSON.stringify(spendSummary((await financeData()).txns, from, to));
    },
  });

  bb.agents.registerTool({
    name: "finance_import",
    description:
      "Import statement files the user sent, such as Nubank CSV exports, OFX files, or Itaú statement and fatura PDFs. Copies them into the statements folder, skips files already imported, and merges everything into ledger.csv. Fatura PDFs are checked against their printed total.",
    parameters: z.object({ paths: z.array(z.string().min(1)).min(1) }),
    async execute({ paths }) {
      return importStatements(paths);
    },
  });

  bb.agents.registerTool({
    name: "finance_uncategorized",
    description:
      "The biggest counterparties and merchants with no category yet, with total, count and an example description. Ask the user what they are, then call finance_categorize.",
    parameters: z.object({ from: dayParam.optional(), to: dayParam.optional(), limit: z.number().int().min(1).max(50).default(15) }),
    async execute({ from, to, limit }) {
      const rows = (await financeData()).txns.filter((txn) => (from === undefined || txn.day >= from) && (to === undefined || txn.day <= to));
      return JSON.stringify(uncategorized(rows, limit));
    },
  });

  bb.agents.registerTool({
    name: "finance_categorize",
    description: `Save a rule that puts every transaction whose counterparty or description contains the given words in a category, past and future. Use the user's own words for categories, such as Terapia or Aluguel. Use ${JSON.stringify("Interno")} for transfers between the user's own accounts so they leave the totals. Saving the same words again replaces the rule.`,
    parameters: categoryRuleSchema,
    async execute(rule) {
      await bb.storage.kv.set(RULES_KEY, upsertRule(await readRules(), rule));
      const data = await financeData(true);
      bb.rpc.experimental_invalidate(["finance"]);
      const matched = data.allTxns.filter((txn) => txn.category === rule.category).length;
      return `Saved. ${matched} transactions are now in ${rule.category}.`;
    },
  });

  bb.agents.registerTool({
    name: "finance_budget",
    description: "Set a monthly spending limit in BRL for a category, or clear it with amount null. bb tells the inbox worker when imported charges push a category past 80% and 100% of its limit.",
    parameters: z.object({ category: z.string().trim().min(1), amount: z.number().positive().nullable() }),
    async execute({ category, amount }) {
      await saveBudget(category, amount);
      return amount === null ? `Cleared the ${category} budget.` : `${category}: R$ ${amount.toFixed(2)} per month.`;
    },
  });

  bb.agents.registerTool({
    name: "finance_budgets",
    description: "Each category's monthly limit and what was spent against it in a month (YYYY-MM, default the newest month with data).",
    parameters: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).nullable().default(null) }),
    async execute({ month }) {
      const { txns } = await financeData();
      const usage = budgetUsage(txns, month ?? txns[0]?.day.slice(0, 7) ?? localDay(Date.now()).slice(0, 7), await readBudgets());
      return usage.length === 0 ? "No budgets yet." : JSON.stringify(usage);
    },
  });

  bb.agents.registerTool({
    name: "finance_projection",
    description: "The next 6 faturas' months: income (the monthly salary setting at today's dollar rate when set, with extra as the average above it, otherwise average income) and usual spending (no parcelas) from the 3 full months before the latest fatura, plus parcelas already committed, and what is left.",
    parameters: z.object({}),
    async execute() {
      return JSON.stringify(projection((await financeData()).txns, 6, await salaryInBrl()));
    },
  });

  bb.agents.registerTool({
    name: "finance_rules",
    description: "List the saved category rules.",
    parameters: z.object({}),
    async execute() {
      const rules = await readRules();
      return rules.length === 0 ? "No rules yet." : rules.map((rule) => `${rule.match} -> ${rule.category}`).join("\n");
    },
  });

  bb.agents.registerTool({
    name: "finance_committed",
    description:
      "How much future faturas already owe from parcelas, per month, projected from the remaining installments on each card's latest statement.",
    parameters: z.object({}),
    async execute() {
      return JSON.stringify(committedMonths((await financeData()).txns));
    },
  });

  bb.agents.registerTool({
    name: "finance_recurring",
    description:
      "Charges that repeat monthly, such as subscriptions, with the latest and previous amount, priceChange in percent when it went up, and stopped when it has not been charged for 40 days.",
    parameters: z.object({}),
    async execute() {
      return JSON.stringify(recurringCharges((await financeData()).txns, localDay(Date.now())));
    },
  });

  bb.agents.configure((context) => {
    if (context.pluginMetadata.newsBrief === true) return { tools: ["news_brief_set"], skills: [] };
    if (finances && context.pluginMetadata.finance === true) {
      return {
        tools: ["assistant_notify", "todo_add", "todo_list", "finance_accounts", "fatura_record", "finance_transactions", "finance_summary", "finance_committed", "finance_recurring", "finance_import", "finance_uncategorized", "finance_categorize", "finance_rules", "finance_budget", "finance_budgets", "finance_projection"],
        skills: [],
        instructions: financeInstructions(),
      };
    }
    if (context.pluginMetadata.inbox === true) {
      return {
        tools: ["assistant_notify", "todo_add", "todo_done", "todo_list", "slack_search", "slack_thread", "email_search", "email_read", "calendar_events", ...financeTools("finance_accounts", "fatura_record", "finance_transactions", "finance_summary", "finance_committed", "finance_recurring")],
        skills: [],
        instructions: inboxInstructions(knownBills, finances),
      };
    }
    return context.thread.id === threadId
      ? {
          tools: ["assistant_notify", "todo_add", "todo_done", "todo_list", "habit_add", "habit_done", "habit_list", "news_brief_set", "slack_search", "slack_thread", "email_search", "email_read", "calendar_events", "calendar_list", "calendar_add", ...financeTools("finance_accounts", "fatura_record", "finance_transactions", "finance_summary", "finance_committed", "finance_recurring", "finance_import", "finance_uncategorized", "finance_categorize", "finance_rules", "finance_budget", "finance_budgets", "finance_projection")],
          skills: [],
          instructions: assistantInstructions(context.thread.id, finances),
        }
      : { tools: [], skills: [] };
  });

  bb.events.on("thread.idle", ({ thread }) => {
    if (thread.id === threadId) bb.rpc.experimental_invalidate(["home"]);
  });

  bb.rpc.register(assistantRpcContract, {
    async "assistant.thread"() {
      return { threadId: await ensureThread() };
    },
    async "assistant.home"() {
      const [todos, habits, reminders, events, dollar, news, finance] = await Promise.all([
        readTodos(),
        readHabits(),
        assistantReminders(),
        upcomingEvents(),
        dollarQuote(),
        todaysNews(),
        financeHome(),
      ]);
      const now = Date.now();
      return { todos: openTodos(todos), habits: habits.map((habit) => habitProgress(habit, now)), reminders, events, dollar, news, finance };
    },
    async "assistant.todoDone"({ id }) {
      await finishTodo(id);
      return { ok: true as const };
    },
    async "assistant.todoUpdate"({ id, ...change }) {
      await writeTodos(updateTodo(await readTodos(), id, change));
      return { ok: true as const };
    },
    async "assistant.todoDelete"({ id }) {
      await writeTodos((await readTodos()).filter((todo) => todo.id !== id));
      return { ok: true as const };
    },
    async "assistant.newsRefresh"() {
      await requestNewsBrief();
      return { ok: true as const };
    },
    async "assistant.habitToggle"({ id, day }) {
      await toggleHabit(id, day);
      return { ok: true as const };
    },
    async "assistant.reminderDone"({ id }) {
      await finishReminder(id);
      return { ok: true as const };
    },
    async "assistant.financeLock"() {
      return { hasPin: (await bb.storage.kv.get<string>(PIN_KEY)) !== undefined };
    },
    async "assistant.financeUnlock"({ pin }) {
      if (!finances) throw new Error(FINANCES_OFF);
      const valid = pinSchema.parse(pin);
      const stored = await bb.storage.kv.get<string>(PIN_KEY);
      if (stored !== undefined) return financeLock.unlock(valid, stored);
      const created = hashPin(valid);
      await bb.storage.kv.set(PIN_KEY, created);
      bb.rpc.experimental_invalidate(["financeLock"]);
      return financeLock.unlock(valid, created);
    },
    async "assistant.finance"({ token, months, end }) {
      financeLock.assertUnlocked(token);
      const data = await financeData();
      const newest = data.txns[0]?.day ?? localDay(Date.now());
      const endMonth = end ?? (Number(newest.slice(8, 10)) <= 7 ? shiftMonth(newest.slice(0, 7), -1) : newest.slice(0, 7));
      const start = new Date(`${endMonth}-01T00:00:00Z`);
      start.setUTCMonth(start.getUTCMonth() - (months - 1));
      const last = new Date(Date.UTC(Number(endMonth.slice(0, 4)), Number(endMonth.slice(5, 7)), 0));
      return financeDashboard(data, start.toISOString().slice(0, 10), last.toISOString().slice(0, 10), await readBudgets(), await salaryInBrl());
    },
    async "assistant.financeTxns"({ token, from, to, by, name }) {
      financeLock.assertUnlocked(token);
      return spendingIn((await financeData()).txns, from, to, by, name).map((txn) => ({
        key: txn.key,
        day: txn.day,
        account: txn.account,
        description: txn.description,
        value: txn.value,
        category: txn.category,
      }));
    },
    async "assistant.financeBudget"({ token, category, amount }) {
      financeLock.assertUnlocked(token);
      await saveBudget(category, amount);
      return { ok: true as const };
    },
    async "assistant.financeThread"({ token }) {
      financeLock.assertUnlocked(token);
      return { threadId: await ensureFinanceThread() };
    },
    async "assistant.financeCsv"({ token }) {
      financeLock.assertUnlocked(token);
      return { csv: ledgerCsv((await financeData()).allTxns), fileName: `ledger-${localDay(Date.now())}.csv` };
    },
    async "assistant.financeAsk"({ token }) {
      financeLock.assertUnlocked(token);
      await bb.sdk.threads.send({
        threadId: await ensureFinanceThread(),
        mode: "auto",
        input: [{ type: "text", text: FINANCE_ASK_PROMPT, mentions: [] }],
      });
      return { ok: true as const };
    },
    async "assistant.check"() {
      return checkSources();
    },
    async "assistant.badge"() {
      return { unseen: (await bb.storage.kv.get<number>(UNSEEN_KEY)) ?? 0 };
    },
    async "assistant.seen"() {
      await bb.storage.kv.set(UNSEEN_KEY, 0);
      bb.rpc.experimental_invalidate(["badge"]);
      return { unseen: 0 };
    },
  });

  await placeAtTopOfSidebar().catch((error: unknown) => {
    bb.log.warn(`could not place Assistant at the top of the sidebar: ${String(error)}`);
  });

  bb.background.schedule("check-sources", "*/10 * * * *", async () => {
    await checkSources();
  });

  bb.background.schedule("habit-reminders", "0 * * * *", remindHabits);

  bb.background.schedule("todo-due-reminders", "0 9 * * *", remindDueTodos);

  bb.background.schedule("news-brief", "0 7 * * *", requestNewsBrief);

  bb.background.schedule("finance-charges", "15 */3 * * *", async () => {
    if (finances) await checkFinance();
  });

  bb.background.schedule("finance-check", "0 8 * * *", async () => {
    if (finances) await requestFinanceCheck();
  });

  bb.cli.register(
    defineCli({
      name: "assistant",
      summary: "Open the personal assistant thread and check Slack and email",
      commands: {
        thread: cliCommand({
          summary: "Print the assistant thread id, starting the thread if needed",
          async run() {
            return { exitCode: 0, stdout: await ensureThread() };
          },
        }),
        todos: cliCommand({
          summary: "List open to-dos",
          async run() {
            const todos = openTodos(await readTodos());
            const lines = todos.map(
              (todo) => `${todo.id}  ${todo.title}${todo.dueAt === null ? "" : `  due ${new Date(todo.dueAt).toISOString()}`}`,
            );
            return { exitCode: 0, stdout: lines.length === 0 ? "No open to-dos." : lines.join("\n") };
          },
        }),
        "todo-add": cliCommand({
          summary: "Add a to-do to the home page",
          positionals: [{ name: "title", description: "What to do", required: true }],
          options: { due: { type: "string", description: "Due time as an ISO date, for example 2026-12-01T09:00-03:00" } },
          async run(input) {
            const dueAt = input.options.due === undefined ? null : Date.parse(input.options.due);
            if (Number.isNaN(dueAt)) return { exitCode: 1, stderr: `Not a date: ${input.options.due}` };
            const todo = await addTodo(input.positionals.title, dueAt);
            return { exitCode: 0, stdout: todo.id };
          },
        }),
        "todo-done": cliCommand({
          summary: "Check off a to-do by id",
          positionals: [{ name: "id", description: "To-do id from bb assistant todos", required: true }],
          async run(input) {
            await finishTodo(input.positionals.id);
            return { exitCode: 0, stdout: `Checked off ${input.positionals.id}.` };
          },
        }),
        habits: cliCommand({
          summary: "List habits with today's check, streak and 30 day count",
          async run() {
            const lines = await habitLines();
            return { exitCode: 0, stdout: lines.length === 0 ? "No habits." : lines.join("\n") };
          },
        }),
        "habit-add": cliCommand({
          summary: "Track a daily habit on the home page",
          positionals: [{ name: "title", description: "The habit, for example Academia", required: true }],
          options: { "remind-hour": { type: "string", description: "Local hour 0-23 for a push reminder on days it is not done" } },
          async run(input) {
            const raw = input.options["remind-hour"];
            const remindHour = raw === undefined ? null : Number(raw);
            if (remindHour !== null && !(Number.isInteger(remindHour) && remindHour >= 0 && remindHour <= 23)) {
              return { exitCode: 1, stderr: `Not an hour: ${raw}` };
            }
            const habit = await addHabit(input.positionals.title, remindHour);
            return { exitCode: 0, stdout: habit.id };
          },
        }),
        "habit-done": cliCommand({
          summary: "Toggle a habit's check for today, or for --day",
          positionals: [{ name: "id", description: "Habit id from bb assistant habits", required: true }],
          options: { day: { type: "string", description: "Day as YYYY-MM-DD, today by default" } },
          async run(input) {
            const day = input.options.day ?? localDay(Date.now());
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { exitCode: 1, stderr: `Not a day: ${day}` };
            await toggleHabit(input.positionals.id, day);
            return { exitCode: 0, stdout: `Toggled ${input.positionals.id} for ${day}.` };
          },
        }),
        "google-login": cliCommand({
          summary: "Connect Google Calendar: prints a sign-in URL to open within 10 minutes",
          async run() {
            const client = await googleClient();
            if (client === null) {
              return { exitCode: 1, stderr: "Set Google OAuth client ID and secret in the Assistant plugin settings first." };
            }
            const url = await startGoogleLogin(client, async (refreshToken) => {
              await bb.storage.kv.set(GOOGLE_TOKEN_KEY, refreshToken);
            });
            return { exitCode: 0, stdout: url };
          },
        }),
        events: cliCommand({
          summary: "List calendar events for the next few days",
          options: { days: { type: "string", description: "How many days ahead, 7 by default" } },
          async run(input) {
            const days = Number(input.options.days ?? "7");
            if (!Number.isFinite(days) || days <= 0) return { exitCode: 1, stderr: `Not a day count: ${input.options.days}` };
            const now = new Date();
            const events = await calendarEvents(now, new Date(now.getTime() + days * DAY_MS));
            const lines = events.map((event) => `${event.start}  ${event.title}  (${event.calendar})`);
            return { exitCode: 0, stdout: lines.length === 0 ? "No events." : lines.join("\n") };
          },
        }),
        news: cliCommand({
          summary: "Ask the assistant for today's news brief now",
          async run() {
            await requestNewsBrief();
            return { exitCode: 0, stdout: "Started a news brief run." };
          },
        }),
        accounts: cliCommand({
          summary: "List accounts from the statements folder and upcoming card faturas",
          async run() {
            const { accounts, upcomingFaturas } = await financeAccounts();
            const lines = [
              ...accounts.map(
                (account) =>
                  `${account.label}  ${account.balance === null ? "" : `R$ ${account.balance.toFixed(2)} on ${account.balanceDay}  `}newest ${account.newestTransaction ?? "none"}`,
              ),
              ...upcomingFaturas.map((fatura) => `${fatura.card} fatura  R$ ${fatura.total.toFixed(2)}  due ${fatura.dueDate}`),
            ];
            return { exitCode: 0, stdout: lines.length === 0 ? "No statements or faturas yet." : lines.join("\n") };
          },
        }),
        spending: cliCommand({
          summary: "Show spending and the top merchants for the last N days",
          options: { days: { type: "string", description: "How many days back, 30 by default" } },
          async run(input) {
            const days = Number(input.options.days ?? "30");
            if (!Number.isInteger(days) || days <= 0) return { exitCode: 1, stderr: `Not a day count: ${input.options.days}` };
            const summary = spendSummary((await financeData()).txns, localDay(Date.now() - days * DAY_MS), localDay(Date.now()));
            const lines = [
              `Spent R$ ${summary.spent.toFixed(2)}, income R$ ${summary.income.toFixed(2)} from ${summary.from} to ${summary.to}`,
              ...summary.topMerchants.map((row) => `  ${row.name}  R$ ${row.total.toFixed(2)}  (${row.count})`),
            ];
            return { exitCode: 0, stdout: lines.join("\n") };
          },
        }),
        "finance-import": cliCommand({
          summary: "Copy statement files into the statements folder and merge them into ledger.csv",
          positionals: [{ name: "paths", description: "Absolute paths to Nubank CSV, OFX, or Itaú statement and fatura PDF files", required: true, variadic: true }],
          async run(input) {
            return { exitCode: 0, stdout: await importStatements(input.positionals.paths) };
          },
        }),
        uncategorized: cliCommand({
          summary: "List the biggest counterparties with no category",
          async run() {
            const rows = uncategorized((await financeData()).txns, 20);
            const lines = rows.map((row) => `${row.name}  R$ ${row.total.toFixed(2)}  (${row.count})  ${row.example}`);
            return { exitCode: 0, stdout: lines.length === 0 ? "Everything has a category." : lines.join("\n") };
          },
        }),
        categorize: cliCommand({
          summary: "Put every transaction whose counterparty or description contains MATCH in CATEGORY",
          positionals: [
            { name: "match", description: "Words to look for, such as a person's name, or one transaction's exact key from the ledger's last column", required: true },
            { name: "category", description: "Category name, or Interno for transfers between your own accounts", required: true },
          ],
          async run(input) {
            const rule = categoryRuleSchema.parse({ match: input.positionals.match, category: input.positionals.category });
            await bb.storage.kv.set(RULES_KEY, upsertRule(await readRules(), rule));
            await financeData(true);
            bb.rpc.experimental_invalidate(["finance"]);
            return { exitCode: 0, stdout: `${rule.match} -> ${rule.category}` };
          },
        }),
        export: cliCommand({
          summary: "Write every transaction to ledger.csv in the statements folder, or to --out, and print the path",
          options: { out: { type: "string", description: "Absolute path for a copy of the CSV" } },
          async run(input) {
            const data = await financeData(true);
            const ledgerPath = join(data.folder, LEDGER_FILE);
            if (input.options.out === undefined) return { exitCode: 0, stdout: ledgerPath };
            const out = expandHome(input.options.out);
            await copyFile(ledgerPath, out);
            return { exitCode: 0, stdout: out };
          },
        }),
        budget: cliCommand({
          summary: "Set a monthly spending limit for CATEGORY in BRL, or clear it by leaving out AMOUNT",
          positionals: [
            { name: "category", description: "Category name, as shown on the Finances page", required: true },
            { name: "amount", description: "Limit per month in BRL; leave out to clear" },
          ],
          async run(input) {
            const amount = input.positionals.amount === undefined ? null : z.coerce.number().positive().parse(input.positionals.amount);
            await saveBudget(input.positionals.category, amount);
            return { exitCode: 0, stdout: amount === null ? `Cleared the ${input.positionals.category} budget.` : `${input.positionals.category}: R$ ${amount.toFixed(2)} per month.` };
          },
        }),
        "finance-pin": cliCommand({
          summary: "Set the 4 digit PIN that unlocks the Finances page, or clear it so the page asks for a new one, and lock every open session",
          positionals: [{ name: "pin", description: "4 digits; leave out to clear the PIN" }],
          async run(input) {
            const pin = input.positionals.pin;
            if (pin === undefined) await bb.storage.kv.delete(PIN_KEY);
            else await bb.storage.kv.set(PIN_KEY, hashPin(pinSchema.parse(pin)));
            financeLock.lockAll();
            bb.rpc.experimental_invalidate(["financeLock", "finance"]);
            return { exitCode: 0, stdout: pin === undefined ? "PIN cleared. The Finances page will ask for a new one." : "PIN updated. Open sessions are locked." };
          },
        }),
        "finance-check": cliCommand({
          summary: "Read the statements folder now and send new charges to the assistant",
          async run() {
            const count = await checkFinance();
            return { exitCode: 0, stdout: `${count} new charges sent to the inbox worker.` };
          },
        }),
        check: cliCommand({
          summary: "Check Slack and email now and send new items to the assistant",
          async run() {
            const { slack, email } = await checkSources();
            return { exitCode: 0, stdout: `${slack} Slack pings, ${email} emails sent to the inbox worker.` };
          },
        }),
      },
    }),
  );
}
