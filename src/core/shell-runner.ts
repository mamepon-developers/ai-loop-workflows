import { execSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { planClaudeCliInstall } from "../policies/cache-policy.ts";
import type { AiLoopConfig, RepoCommandsConfig } from "../types/domain.ts";
import {
  CLAUDE_CLI_NPM_PACKAGE,
  CLAUDE_CLI_PREFIX_ENV,
  COREPACK_NPM_PACKAGE,
  SHELL_CAPTURE_MAX_BUFFER_BYTES,
} from "./constants.ts";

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
    maxBuffer: SHELL_CAPTURE_MAX_BUFFER_BYTES,
  }).trim();
}

export function usesCorepackPackageManager(packageManager?: string): boolean {
  const clean = String(packageManager ?? "").trim().toLowerCase();
  if (!clean) return false;
  const managerName = clean.split("@")[0] ?? "";
  return managerName !== "npm";
}

export function buildPackageManagerSetupCommands(
  config: Pick<AiLoopConfig, "packageManager" | "commands">,
): string[] {
  const cmds: string[] = [];
  if (usesCorepackPackageManager(config.packageManager)) {
    cmds.push(`npm install -g ${COREPACK_NPM_PACKAGE}`);
    cmds.push("corepack enable");
    cmds.push(`corepack prepare "${config.packageManager}" --activate`);
  }
  const installCmd = String(config.commands.install ?? "").trim();
  if (installCmd) {
    cmds.push(installCmd);
  }
  return cmds;
}

export function setupPackageManagerAndDeps(
  config: AiLoopConfig,
  runCommand: (command: string, options?: ShellOptions) => void = sh,
): void {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
  };
  for (const cmd of buildPackageManagerSetupCommands(config)) {
    runCommand(cmd, { env });
  }
}

export function runQualityGates(
  config: AiLoopConfig,
  runCommand: (command: string, options?: ShellOptions) => void = sh,
): void {
  const gateKeys: Array<keyof RepoCommandsConfig> = [
    "lint",
    "typecheck",
    "build",
    "test",
  ];
  for (const stepName of gateKeys) {
    const cmd = config.commands[stepName];
    if (cmd) {
      runCommand(cmd);
    }
  }
}

function isClaudeOnPath(): boolean {
  try {
    shCapture("command -v claude");
    return true;
  } catch {
    return false;
  }
}

export interface EnsureClaudeCliDeps {
  env?: NodeJS.ProcessEnv;
  isOnPath?: () => boolean;
  fileExists?: (path: string) => boolean;
  runCommand?: (command: string, options?: ShellOptions) => void;
}

/**
 * Claude Code CLI を用意する。`AI_LOOP_CLAUDE_CLI_PREFIX` が指定されている場合はその prefix に
 * インストールし（actions/cache でキャッシュ可能）、キャッシュヒット時は再インストールを省略する。
 */
export function ensureClaudeCliInstalled({
  env = process.env,
  isOnPath = isClaudeOnPath,
  fileExists = existsSync,
  runCommand = sh,
}: EnsureClaudeCliDeps = {}): void {
  const prefix = env[CLAUDE_CLI_PREFIX_ENV];
  const claudeOnPath = isOnPath();
  const plan = planClaudeCliInstall({
    claudeOnPath,
    prefix,
    cachedBinaryExists:
      !claudeOnPath && !!prefix?.trim()
        ? fileExists(join(prefix.trim(), "bin", "claude"))
        : false,
    packageName: CLAUDE_CLI_NPM_PACKAGE,
  });
  if (plan.action === "skip") return;
  if (plan.action === "install") runCommand(plan.command);
  if (plan.binDir) {
    if (plan.action === "use-cache") {
      console.log(`[shell] Claude Code CLI cache hit: ${plan.binDir}`);
    }
    env.PATH = env.PATH ? `${plan.binDir}${delimiter}${env.PATH}` : plan.binDir;
  }
}
