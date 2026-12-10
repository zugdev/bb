import { readFileSync, readdirSync, realpathSync, rmSync, rmdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { spawn } from "node:child_process";
import { havenCleanupHostContract } from "./contract.js";
import { orphanHashedDbs, treeDbs } from "./names.js";

const PSQL_ENV = { PGPASSWORD: "postgres", PGCONNECT_TIMEOUT: "5" };
const PSQL_ARGS = ["-h", "localhost", "-p", "5432", "-U", "postgres", "-d", "postgres", "-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1"];

function run(command: string, args: readonly string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...PSQL_ENV },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve(stdout.trim())
        : reject(new Error(`${command} ${args.join(" ")} exited with ${code}: ${stderr.trim()}`)),
    );
  });
}

const psql = (sql: string) => run("psql", [...PSQL_ARGS, "-c", sql]);
const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

async function existingDbs(): Promise<string[]> {
  const names = await psql("SELECT datname FROM pg_database WHERE datname LIKE 'haven\\_br\\_%'");
  return names.split("\n").filter(Boolean);
}

async function dropDbs(names: readonly string[]): Promise<void> {
  for (const name of names) await psql(`DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`);
}

function isWorktreeOf(dir: string, mainPath: string): boolean {
  try {
    const marker = readFileSync(join(dir, ".git"), "utf8").trim();
    return marker.startsWith("gitdir:") && marker.slice(7).trim().startsWith(join(mainPath, ".git", "worktrees") + "/");
  } catch {
    return false;
  }
}

async function removeCheckSibling(path: string, mainPath: string): Promise<string | null> {
  const sibling = join(dirname(path), `${basename(path)}-check`);
  if (!isWorktreeOf(sibling, mainPath)) {
    await run("git", ["-C", mainPath, "worktree", "prune"]);
    return null;
  }
  await run("git", ["-C", mainPath, "worktree", "remove", "--force", sibling]).catch(() => undefined);
  rmSync(sibling, { recursive: true, force: true });
  if (readdirSync(dirname(sibling)).length === 0) rmdirSync(dirname(sibling));
  return sibling;
}

async function liveWorktrees(mainPath: string): Promise<string[]> {
  const porcelain = await run("git", ["-C", mainPath, "worktree", "list", "--porcelain"]);
  const paths = porcelain
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
  if (!paths.includes(mainPath)) throw new Error(`git worktree list did not report ${mainPath}`);
  return paths;
}

async function lastCommitAt(path: string): Promise<number | null> {
  const seconds = await run("git", ["-C", path, "log", "-1", "--format=%ct"]).catch(() => "");
  return seconds === "" ? null : Number(seconds) * 1000;
}

async function prStates(path: string, branch: string | null): Promise<string[] | null> {
  if (branch === null) return [];
  try {
    const remote = await run("git", ["-C", path, "remote", "get-url", "origin"]);
    const repo = /github\.com[:/](.+?)(\.git)?$/.exec(remote)?.[1];
    if (repo === undefined) return null;
    const json = await run("gh", ["pr", "list", "--repo", repo, "--head", branch, "--state", "all", "--json", "state"]);
    return (JSON.parse(json) as { state: string }[]).map((pr) => pr.state);
  } catch {
    return null;
  }
}

export default experimental_defineHostEntry({
  contract: havenCleanupHostContract,
  handlers: {
    async teardownWorktree({ path, mainPath }) {
      const dbs = treeDbs(path, mainPath, canonical);
      const existing = new Set(await existingDbs());
      const droppedDbs = [dbs.work, dbs.test].filter((name) => existing.has(name));
      await dropDbs(droppedDbs);
      return { droppedDbs, removedCheck: await removeCheckSibling(path, mainPath) };
    },
    async sweepDbs({ mainPath, apply }) {
      const keep = new Set(
        (await liveWorktrees(mainPath)).flatMap((path) => {
          const dbs = treeDbs(path, mainPath, canonical);
          return [dbs.work, dbs.test];
        }),
      );
      const dbs = orphanHashedDbs(await existingDbs(), keep);
      if (apply) await dropDbs(dbs);
      return { dbs };
    },
    async worktreeFacts({ worktrees }) {
      return Promise.all(
        worktrees.map(async ({ path, branch }) => ({
          path,
          lastCommitAt: await lastCommitAt(path),
          prStates: await prStates(path, branch),
        })),
      );
    },
  },
});
