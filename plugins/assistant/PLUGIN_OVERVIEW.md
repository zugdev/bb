A personal assistant that lives at the top of your sidebar. It reads your Slack pings and email, sorts them by what needs you, drafts replies, watches your bank accounts and cards, and sends you a push notification when something can't wait.

## What you get

- An **Assistant** entry in the sidebar that opens one long running agent thread in your personal workspace.
- Every 10 minutes bb sends new Slack mentions, DMs and unread email to a hidden Inbox thread, so the Assistant thread stays clean. The inbox worker ignores marketing and FYI, adds a to-do for every bill (QuintoAndar, Light, Vivo, Atrium, Naturgy and others) due on its due date, and notifies you only when something needs you. At 9:00 bb pushes a reminder for each to-do due that day.
- The agent notifies your phone, desktop and browser through Push notifications when an item needs you soon.
- Draft replies in the thread. The assistant never sends Slack messages or email.
- An **Assistant** card at the top of the New thread screen, above the project picker. It lists open to-dos and the assistant's reminders (automations that target its thread) due by the end of tomorrow, soonest first. To-dos and one off reminders have a checkbox: ticking a to-do checks it off and ticking a reminder pauses its automation. Repeating reminders show a repeat icon. Below the agenda it shows the dollar in reais with today's change and up to 3 lines of yesterday's major news.
- Daily habits such as the gym sit at the top of the card with a checkbox for today, the current streak and how many of the last 30 days you checked them. On a day you have not checked one, bb sends a push at its remind hour.
- Every day at 7:00 the assistant searches yesterday's news and keeps only what is worth your attention. On a quiet day the card shows no news.
- Money and the Finances page are off by default. Turn them on with **Finances** in the plugin settings or `bb plugin config assistant set finances true`, then reload bb so the page appears.
- Money, with no bank data aggregator. You save statement exports from Nubank and Itaú into a folder on this Mac (OFX, Nubank CSV, and Itaú account statement and card fatura PDFs), or send them to the assistant, which imports them with `finance_import`. bb merges every transaction into one `ledger.csv` in that folder, checks each fatura PDF against its printed total, and every 3 hours imports new transactions and sends them to the inbox worker, flagged as a possible duplicate, a first charge from a merchant, unusually large (R$ 1.000 or more, or 3 times the typical charge) or split into 6 or more parcelas. The inbox worker reads Nubank and Itaú fatura emails and records each card's total and due date. Every day at 8:00 it checks for a fatura due within 3 days with no payment and for checking below an upcoming fatura, on Mondays it posts a weekly summary and nudges you when statements are more than 10 days old, and on the 1st it posts a monthly one. The home card shows checking balance from the newest statement and the next fatura. Data is only as recent as your last export.
- Finances, a page with the spending dashboard next to the assistant chat: money in and out per month, spending by category and by counterparty, what still has no category, checking balances and a CSV export. Categories come from Itaú's own labels and from rules you give the assistant, such as a person's name for Terapia; transfers between your own accounts, fatura payments and investments count as Interno and stay out of the totals. **Accounts left out of totals** hides accounts, such as a relative's, that you still want in `ledger.csv`. Open a category to set its monthly budget; the row then shows spending against it, and bb tells the inbox worker when imported charges push a category past 80% and 100%. **Próximos meses** projects the next 6 faturas' months: income, which is **Monthly salary in US dollars** at today's rate when set with the average above it shown as extra, and usual spending without parcelas from the 3 full months before the latest fatura, plus the parcelas already on the cards. The page asks for a 4 digit PIN, created on first open, and locks again after 15 idle minutes or with **Bloquear**; 5 wrong PINs block attempts for 5 minutes. The inbox sidebar's Tools section holds Blitz and Finances.

## Setup

1. Slack: in each workspace create a Slack app at api.slack.com/apps, add the user scopes `search:read`, `channels:history`, `groups:history`, `im:history` and `mpim:history`, install it, and copy the User OAuth Token (`xoxp-...`). Paste every workspace's token into **Slack user tokens**, separated by spaces.
2. Email: set **IMAP host**, **IMAP user** and **IMAP app password**. For Gmail use `imap.gmail.com` and an app password from myaccount.google.com/apppasswords. For iCloud use `imap.mail.me.com`.
3. Google Calendar: in Google Cloud Console create a project, enable the Google Calendar API, set up the OAuth consent screen with yourself as a test user, and create an OAuth client of type Desktop app. Paste its ID and secret into **Google OAuth client ID** and **Google OAuth client secret**, run `bb assistant google-login` and open the URL it prints within 10 minutes. For iCloud or another CalDAV server, set **CalDAV server**, **CalDAV user** and **CalDAV app password** instead. **Calendar feed URLs** takes read only iCal URLs.
4. Banks: turn on **Finances**, create the folder in **Bank statements folder**, `~/Documents/Extratos` by default, and save exports there. From Itaú, save the account statement and each card fatura as PDF or OFX; reading PDFs needs `pdftotext` (`brew install poppler`). From Nubank, use the fatura CSV or OFX the app emails and the account statement CSV (Perfil → Extrato). Overlapping exports are merged, so save a fresh one whenever you like. Fatura emails need the email settings from step 2.
5. Turn on a channel in Push notifications so notifications reach you.

The first check after setup records where your Slack and inbox are, so you only get items that arrive after that.

## Agent tools

Only the assistant thread gets these tools, and the `finance_*` and `fatura_record` ones only while **Finances** is on: `assistant_notify`, `todo_add`, `todo_done`, `todo_list`, `habit_add`, `habit_done`, `habit_list`, `news_brief_set`, `slack_search`, `slack_thread`, `email_search`, `email_read`, `calendar_events`, `calendar_list`, `calendar_add`, `finance_accounts`, `fatura_record`, `finance_transactions`, `finance_summary`, `finance_committed`, `finance_recurring`, `finance_import`, `finance_uncategorized`, `finance_categorize`, `finance_rules`, `finance_budget`, `finance_budgets` and `finance_projection`. Email is opened read only, so reading an email does not mark it read. `calendar_events` reads every CalDAV calendar and feed with recurring events expanded; `calendar_add` writes to your primary Google calendar, a named Google or CalDAV calendar, or CalDAV when Google is not connected.

## CLI

- `bb assistant thread`: print the assistant's thread id, starting the thread if needed.
- `bb assistant todos`, `bb assistant todo-add <title> [--due ISO]`, `bb assistant todo-done <id>`: list, add and check off to-dos.
- `bb assistant habits`: list habits with today's check, streak, 30 day count and total.
- `bb assistant habit-add <title> [--remind-hour H]`: track a daily habit, with a push at local hour H on days it is not checked.
- `bb assistant habit-done <id> [--day YYYY-MM-DD]`: toggle a habit's check for today or another day.
- `bb assistant google-login`: print a Google sign-in URL that connects Google Calendar.
- `bb assistant events [--days N]`: list calendar events for the next N days, 7 by default.
- `bb assistant news`: ask the assistant for today's news brief now.
- `bb assistant accounts`: list accounts from the statements folder with balances and the newest transaction, plus upcoming faturas.
- `bb assistant spending [--days N]`: spending and the top merchants for the last N days, 30 by default.
- `bb assistant finance-import <paths...>`: copy statement files into the statements folder, skip ones already there, and merge them into `ledger.csv`.
- `bb assistant uncategorized`: list the biggest counterparties with no category.
- `bb assistant categorize <match> <category>`: put every transaction whose counterparty or description contains `match` in `category`.
- `bb assistant budget <category> [amount]`: set a category's monthly budget in BRL, or clear it.
- `bb assistant finance-pin [pin]`: set the Finances PIN, or clear it so the page asks for a new one. Either way open sessions are locked.
- `bb assistant export [--out <path>]`: print the path of `ledger.csv`, or copy it to `--out`.
- `bb assistant finance-check`: read the statements folder now and send new charges to the inbox worker.
- `bb assistant check`: check Slack and email now instead of waiting for the next 10 minute run.
