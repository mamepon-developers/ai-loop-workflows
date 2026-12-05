import { execSync, spawnSync } from "node:child_process";
import type { AiLoopConfig, RepoCommandsConfig } from "../types/domain.ts";
import {
  CLAUDE_CLI_NPM_PACKAGE,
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

export function ensureClaudeCliInstalled(): void {
  try {
    shCapture("command -v claude");
  } catch {
    sh(`npm install -g ${CLAUDE_CLI_NPM_PACKAGE}`);
  }
}
