---
name: slack
description: "Read Slack channels, threads and search results from any of gus's connected workspaces with bb slack. Read only: use it when a task needs what was said in Slack, such as a channel's discussion, a linked message or a decision."
---

# Slack (read only)

```sh
bb slack read <#channel|channel id|slack link> [--workspace <name>] [--since 7d] [--until 1d] [--limit 2000] [--skip-threads] [--json]
bb slack channels [--workspace <name>] [--query text] [--all] [--json]
bb slack search <query...> [--workspace <name>] [--limit 20] [--json]
bb slack workspace list [--json]
bb slack setup
bb slack workspace import --session-stdin
bb slack workspace add --token-stdin
bb slack workspace remove <workspace>
```

1. `read` prints a channel oldest first as `[YYYY-MM-DD HH:MM] author: text`, with thread replies indented under their parent. Mentions, channel links and URLs are turned into plain text. `--since` defaults to 7 days. For a whole channel pass a long window such as `--since 365d` and redirect to a file in thread storage instead of reading it into context.
2. A Slack link (`https://<team>.slack.com/archives/C.../p...`) picks the workspace and channel by itself. Otherwise pass `--workspace` when more than one workspace is added; `bb slack workspace list` names them.
3. `search` takes Slack's own syntax: `in:#eng from:@ana after:2026-11-01 "exact phrase"`. Results come newest first with permalinks.
4. The plugin only calls read methods (auth.test, conversations.list, conversations.history, conversations.replies, users.info, search.messages) and refuses any other, so nothing here can post, react or edit. Agents see what gus can see in public and private channels; DMs are not read.
5. Connecting workspaces is gus's step and `bb slack setup` prints both ways. The browser way needs no Slack app: a DevTools snippet on app.slack.com copies the d cookie and the xoxc session token of every signed-in workspace, and `pbpaste | bb slack workspace import --session-stdin` adds them all. Signing out of Slack in that browser ends the session, so `invalid_auth` means gus has to run it again. The app way creates a Slack app with read scopes and pipes its xoxp token to `bb slack workspace add --token-stdin`.
6. Tokens and the cookie live in `workspaces.json` in the plugin's storage directory with mode 0600. Never print or copy them.
