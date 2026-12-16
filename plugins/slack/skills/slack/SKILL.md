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
bb slack workspace add --token-stdin
bb slack workspace remove <workspace>
```

1. `read` prints a channel oldest first as `[YYYY-MM-DD HH:MM] author: text`, with thread replies indented under their parent. Mentions, channel links and URLs are turned into plain text. `--since` defaults to 7 days. For a whole channel pass a long window such as `--since 365d` and redirect to a file in thread storage instead of reading it into context.
2. A Slack link (`https://<team>.slack.com/archives/C.../p...`) picks the workspace and channel by itself. Otherwise pass `--workspace` when more than one workspace is added; `bb slack workspace list` names them.
3. `search` takes Slack's own syntax: `in:#eng from:@ana after:2026-11-01 "exact phrase"`. Results come newest first with permalinks.
4. The tokens are Slack user tokens with only read scopes (channels:history, channels:read, groups:history, groups:read, users:read, search:read), so nothing here can post, react or edit. DMs are not readable. Agents see what gus can see in public and private channels.
5. Connecting a workspace is gus's step: `bb slack setup` prints a link that creates a Slack app from a manifest. He installs it and pipes the User OAuth Token to `bb slack workspace add --token-stdin`. Tokens live in `~/.bb/plugins/slack/files/workspaces.json` with mode 0600. Never print or copy them.
