---
name: token-usage
description: "See where Claude Code, Codex, Antigravity (Gemini) and other agents' tokens went: cost at API prices and token counts by provider, date range, project, thread, model, agent, token type or day. Use when the user asks what used their tokens, what a thread or project cost, or how to spend less."
---

# Token usage

The page is under Tools in the sidebar, at `/plugins/token-usage/token-usage`. The CLI prints the same numbers:

```sh
bb token-usage report [--days 30 | --from 2026-12-01 --to 2026-12-15] [--by provider|project|thread|model|agent|type|day] [--provider <id>] [--project <id>] [--limit 20] [--json]
bb token-usage thread [<id>] [--days 30 | --from <day> --to <day>] [--json]
bb token-usage collect [--json]
```

1. `report` prints cost, share of the total and tokens per row. `--by provider`, `--by project` and `--by thread` print the ids that `--provider`, `--project` and `thread` take. `--json` returns every breakdown at once. `--days` counts today as day 1. `--from` and `--to` are both included, and either can be left out.
2. `thread` splits one thread by token type, model and subagent. Without an id it reports on the current thread.
3. From a plugin or script, call the `usage.report` and `usage.thread` RPC methods of the `token-usage` plugin.

## What the numbers mean

1. Costs are API list prices from `plugins/token-usage/prices.ts`. A subscription doesn't bill them. A model missing from that file shows its tokens with "no known price" and adds $0, so add its price there when one appears.
2. For Claude Code and Codex the source is the session logs on every connected machine: `~/.claude/projects` and `~/.codex/{sessions,archived_sessions}`. New lines are read every 5 minutes and when the page or a command asks, and stored in the plugin's database, so history survives log cleanup.
3. Antigravity and other ACP agents report their usage to bb once per turn, so each turn counts as one response, dated when it ended. Their sessions outside bb are not counted.
4. Each model response counts once, even when a forked session copies it. The oldest log keeps it.
5. A Claude Code or Codex session started outside bb is listed by its folder, and counts towards a bb project when it ran inside that project's folder.
6. Subagent cost is included in its thread. "Main agent" is everything that no subagent did.

## Finding savings

1. High cache writes mean context was rebuilt: a long thread resumed after its cache expired, or many subagents that each load their own context.
2. High cache reads mean long threads. Each response rereads the whole context, so start a new thread per task.
3. Compare `--by agent` with `--by model` to see whether subagents run on an expensive model.
