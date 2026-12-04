import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { accessSync, constants } from "node:fs";
import {
  experimental_hostToolchain as hostToolchain,
  experimental_spawnHostProcess as spawn,
} from "@get-bb/plugin-sdk/process";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { btwHostContract } from "./contract.js";

const TIMEOUT_MS = 3 * 60_000;

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function claudeExecutable(): string {
  const found =
    hostToolchain.resolve("claude", { env: process.env }) ??
    [join(homedir(), ".local", "bin", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].find(isExecutable);
  if (found === undefined || found === null) throw new Error("The claude CLI is not installed on this machine");
  return found;
}

function ask(system: string, prompt: string): Promise<string> {
  const args = [
    "-p",
    "--tools",
    "",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--output-format",
    "text",
    "--system-prompt",
    system,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(claudeExecutable(), args, {
      cwd: tmpdir(),
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`claude exited with ${code}: ${(stderr || stdout).trim().slice(-1_000)}`));
    });
    child.stdin.end(prompt);
  });
}

export default experimental_defineHostEntry({
  contract: btwHostContract,
  handlers: {
    async ask({ system, prompt }) {
      return { answer: await ask(system, prompt) };
    },
  },
});
