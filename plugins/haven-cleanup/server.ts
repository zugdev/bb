import { cliCommand, defineCli, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { havenCleanupHostContract } from "./contract.js";
import { isIsolationWorktree, verdict } from "./eligibility.js";

const HAVEN_PROJECT_ID = "proj_b7unixj6ir";
const HAVEN_MAIN = "/Users/gus/prog/hav/haven";
const ISOLATION_WORKTREE_ROOTS = ["/Users/gus/prog/hav/haven/.claude/worktrees", "/Users/gus/prog/bb/.claude/worktrees"];
const STORAGE_PLUGIN_ID = "bb--storage-retention";

const scannedWorktreeSchema = z.object({
  path: z.string(),
  branch: z.string().nullable(),
  locked: z.boolean(),
  changedFileCount: z.number().nullable(),
  unsavedCommitCount: z.number().nullable(),
});
const hostStorageSchema = z.object({
  scan: z.object({ state: z.string() }),
  report: z.object({ scannedAt: z.number(), externalWorktrees: z.array(scannedWorktreeSchema) }).nullable(),
});
const removalSchema = z.object({
  removedCount: z.number(),
  removedBytes: z.number(),
  skipped: z.array(z.object({ path: z.string(), reasons: z.array(z.string()) })),
  failed: z.array(z.object({ path: z.string(), message: z.string() })),
});

export default function havenCleanupPlugin(bb: BbPluginApi) {
  const host = bb.hosts.experimental_client({ contract: havenCleanupHostContract });

  async function serverHostId(): Promise<string> {
    const { primaryHostId } = await bb.sdk.system.config();
    if (primaryHostId === null) throw new Error("This bb server has no host daemon of its own");
    return primaryHostId;
  }

  const storage = <T>(method: string, input: { hostId: string; paths?: string[]; force?: boolean }, outputSchema: z.ZodType<T>) =>
    bb.sdk.plugins.callRpc({ pluginId: STORAGE_PLUGIN_ID, method, input, outputSchema });

  async function lastScan(hostId: string) {
    const { report } = await storage("host", { hostId }, hostStorageSchema);
    if (report === null) throw new Error("No storage scan yet; run `bb storage usage --rescan` and retry once it finishes");
    return report;
  }

  async function pruneStaleWorktrees(apply: boolean) {
    const hostId = await serverHostId();
    const report = await lastScan(hostId);
    const candidates = report.externalWorktrees.filter((w) => isIsolationWorktree(w.path, ISOLATION_WORKTREE_ROOTS));
    const facts = await host.call(
      "worktreeFacts",
      { worktrees: candidates.map(({ path, branch }) => ({ path, branch })) },
      { hostId, timeoutMs: 5 * 60_000 },
    );
    const now = Date.now();
    const verdicts = candidates.map((worktree, i) => ({
      path: worktree.path,
      branch: worktree.branch,
      ...verdict(worktree, facts[i] ?? { lastCommitAt: null, prStates: null }, now),
    }));
    const eligible = verdicts.filter((v) => v.eligible).map((v) => v.path);
    const removal =
      apply && eligible.length > 0
        ? await storage("removeExternalWorktrees", { hostId, paths: eligible, force: false }, removalSchema)
        : null;
    if (apply) await storage("scanHost", { hostId }, hostStorageSchema);
    return { applied: apply, scannedAt: new Date(report.scannedAt).toISOString(), eligible: verdicts.filter((v) => v.eligible), kept: verdicts.filter((v) => !v.eligible), removal };
  }

  async function sweepDbs(apply: boolean) {
    return host.call("sweepDbs", { mainPath: HAVEN_MAIN, apply }, { hostId: await serverHostId(), timeoutMs: 5 * 60_000 });
  }

  bb.events.on("experimental_environment.removed", async ({ removal }) => {
    if (removal.path === null || removal.hostId === null || !removal.providerOwnedPath) return;
    if (removal.path === HAVEN_MAIN) return;
    const environment = await bb.sdk.environments.get({ environmentId: removal.environmentId });
    if (environment.projectId !== HAVEN_PROJECT_ID) return;
    const result = await host.call(
      "teardownWorktree",
      { path: removal.path, mainPath: HAVEN_MAIN },
      { hostId: removal.hostId, timeoutMs: 2 * 60_000 },
    );
    bb.log.info(
      `haven worktree ${removal.path} removed: dropped [${result.droppedDbs.join(", ")}], check worktree ${result.removedCheck ?? "none"}`,
    );
  });

  const apply = { type: "boolean", description: "Remove them; without it, only list what would be removed" } as const;
  bb.cli.register(
    defineCli({
      name: "haven-cleanup",
      summary: "Clean up haven worktree databases and stale isolation worktrees",
      commands: {
        dbs: cliCommand({
          summary: "Drop haven_br_* databases keyed by a worktree path that no haven worktree has anymore",
          options: { apply },
          async run(input) {
            return { exitCode: 0, stdout: JSON.stringify(await sweepDbs(input.options.apply === true), null, 2) };
          },
        }),
        "stale-worktrees": cliCommand({
          summary:
            "Remove clean isolation worktrees under the haven and bb .claude/worktrees whose PR is merged or closed, or with no PR and no commit in 14 days",
          options: { apply },
          async run(input) {
            return {
              exitCode: 0,
              stdout: JSON.stringify(await pruneStaleWorktrees(input.options.apply === true), null, 2),
            };
          },
        }),
      },
    }),
  );
}
