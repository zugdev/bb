---
name: haven-dev-perf
description: "Query haven dev server timings (boot, graph evaluation, routes, server actions) collected from every haven worktree's .devlogs, and run the daily regression report."
---

# Haven dev perf

```sh
bb haven-dev-perf top [--since 7d] [--kind all|startup|request|action] [--limit 20] [--json]
bb haven-dev-perf report [--skip-thread] [--quiet] [--json]
bb haven-dev-perf collect [--json]
```

1. Every 5 minutes, and when a haven thread is archived, the plugin reads new lines from `.devlogs/*.log` in `~/prog/hav/haven`, `~/prog/hav/.trees/*`, `~/prog/hav/haven/.claude/worktrees/*` and `~/.bb/plugins/environment-git-worktree/host-data/worktrees/thr_*/haven`. It tracks each file's offset, inode and birth time, so a log that `haven app dev` recreates is read from the start. Each sample is stored with the worktree, its branch and short HEAD at collection time, and the log file's mtime as its timestamp. `collect` runs it now.
2. Metrics: `boot` (`VITE ... ready in`), `graph evaluation` (`rsc and ssr graphs evaluated in`), `boot + graph evaluation` (a boot plus the first graph evaluation after it), `<METHOD> <route>` for requests with UUIDs, numbers and long hex ids replaced by `:id`, and `action <name>` for server action timings (`└ ƒ name in Nms`). HMR updates are counted only, since the dev server logs no HMR timings.
3. `top` prints count, p50, p95 and max per metric over the window, slowest p95 first.
4. `report` compares the last 24h with the 7 days before it and writes `~/.bb/thread-storage/haven-dev-perf/<date>.md`. A breach is `boot + graph evaluation` p95 over 20 s, a page GET (not `/api`) p95 over 1.5 s or a POST or server action p95 over 500 ms with at least 5 samples, or any metric whose p50 rose more than 50% with at least 5 samples in both windows. On a breach it starts one thread per day in the haven project naming the metrics, the numbers and the first branches and commits over the limit. `--skip-thread` only writes the report; `--quiet` prints nothing unless a thread was started.
5. A daily script automation in the bb project runs `bb haven-dev-perf report --quiet`. Data lives in the plugin database at `~/.bb/plugins/haven-dev-perf/data.db`.
