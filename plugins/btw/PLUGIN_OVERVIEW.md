Ask a quick side question about a thread without adding it to the thread or the agent's session.

## What you get

- Start a message with `/btw` in a thread's composer. The message is never sent to the agent; the answer shows in a card above the composer until you dismiss it.
- `bb btw <question> [--thread <id>]` answers the same way from a terminal or an agent, defaulting to the current thread.

## How it works

The plugin reads the thread's conversation and runs the `claude` CLI once on the thread's machine with no tools, no MCP servers, no settings and no saved session. A `message.dispatch` hook refuses any message that starts with `/btw`, so the question stays out of the thread even when the app is not loaded. Answers live in memory and are cleared when the plugin reloads.
