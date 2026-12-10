---
name: haven-cleanup
description: "Drop the databases and check worktree a removed haven worktree leaves behind, and prune stale isolation worktrees in the haven and bb checkouts."
---

# Haven cleanup

```sh
bb haven-cleanup dbs [--apply]
bb haven-cleanup stale-worktrees [--apply]
```

1. When bb removes a worktree environment of the haven project (`proj_b7unixj6ir`), the plugin drops its `haven_br_<slug>_<fnv hash>` database pair with psql on localhost:5432 and removes its `<name>-check` sibling worktree. Names follow `tree_dbs_in` in haven's `rust/cli/src/core/local.rs`. Results go to `bb plugin logs haven-cleanup`.
2. `dbs` lists `haven_br_*` databases whose name ends in an 8 digit hex path hash and that no registered worktree of `/Users/gus/prog/hav/haven` maps to. `--apply` drops them. Databases with plain names are never touched.
3. `stale-worktrees` reads the last `bb storage` scan and lists worktrees directly under `/Users/gus/prog/hav/haven/.claude/worktrees/` and `/Users/gus/prog/bb/.claude/worktrees/` that are unlocked, have no uncommitted changes or commits on no branch, and either have a merged or closed PR for their branch and none open, or have no PR and no commit in 14 days. `--apply` removes them through `bb storage remove-external-worktrees`, which keeps branches and rechecks each worktree, then starts a new scan for the next run. `.trees/` worktrees are never candidates.
4. The weekly `Prune haven and bb isolation worktrees` automation runs `stale-worktrees --apply` and then `dbs --apply`.
