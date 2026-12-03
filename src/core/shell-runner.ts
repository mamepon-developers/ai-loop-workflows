import { execSync, spawnSync } from "node:child_process";
import type { AiLoopConfig, RepoCommandsConfig } from "../types/domain.ts";

export interface ShellOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export function sh(
  command: string,
  { cwd = process.cwd(), env = process.env }: ShellOptions = {},
): void {
  console.log(`[shell] $ ${command}`);
  const res = spawnSync("bash", ["-euo", "pipefail", "-c", command], {
    cwd,
    env,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (exit ${res.status}): ${command}`);
  }
}

export function shCapture(
  command: string,
  { cwd = process.cwd(), env = process.env }: ShellOptions = {},
): string {
  return execSync(command, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024,
  }).trim();
}

export function setupPackageManagerAndDeps(config: AiLoopConfig): void {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
  };
  sh("npm install -g corepack@latest", { env });
  sh("corepack enable", { env });
  sh(`corepack prepare "${config.packageManager}" --activate`, { env });
  sh(config.commands.install, { env });
}

export function runQualityGates(config: AiLoopConfig): void {
  const gateKeys: Array<keyof RepoCommandsConfig> = [
    "lint",
    "typecheck",
    "build",
    "test",
  ];
  for (const stepName of gateKeys) {
    const cmd = config.commands[stepName];
    if (cmd) {
      sh(cmd);
    }
  }
}

export function ensureClaudeCliInstalled(): void {
  try {
    shCapture("command -v claude");
  } catch {
    sh("npm install -g @anthropic-ai/claude-code");
  }
}
