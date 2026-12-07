import { execSync, spawnSync } from "node:child_process";
import { COREPACK_NPM_PACKAGE, SHELL_CAPTURE_MAX_BUFFER_BYTES } from "../constants/index.ts";
import type { RepoCommandsDto } from "../dto/index.ts";

export type ShellOptions = { cwd?: string; env?: NodeJS.ProcessEnv };
export type ShellRunFn = (command: string, options?: ShellOptions) => void;
export type ShellCaptureFn = (command: string, options?: ShellOptions) => string;
export type PackageManagerSetupInput = { packageManager?: string; commands: Partial<RepoCommandsDto> };

export interface IShellExecutor {
  run(command: string, options?: ShellOptions): void;
  capture(command: string, options?: ShellOptions): string;
  setupPackageManager(input: PackageManagerSetupInput): void;
  runQualityGates(commands: Partial<RepoCommandsDto>, options?: { restoreFormatterChanges?: boolean }): void;
}

const QUALITY_GATE_KEYS = ["lint", "typecheck", "build", "test"] as const;

export function usesCorepack(packageManager?: string): boolean {
  const name = String(packageManager ?? "").trim().toLowerCase().split("@")[0] ?? "";
  return name !== "" && name !== "npm";
}

export function buildSetupCommands(input: PackageManagerSetupInput): string[] {
  const cmds: string[] = [];
  if (usesCorepack(input.packageManager)) cmds.push(`npm install -g ${COREPACK_NPM_PACKAGE}`, "corepack enable", `corepack prepare "${input.packageManager}" --activate`);
  const install = String(input.commands.install ?? "").trim();
  if (install) cmds.push(install);
  return cmds;
}

const CHANGED_TRACKED_FILES_COMMAND = "git diff --name-only HEAD";
const toPathSet = (output: string): Set<string> => new Set(output.split("\n").map((l) => l.trim()).filter(Boolean));

const defaultRun: ShellRunFn = (command, { cwd = process.cwd(), env = process.env } = {}) => {
  console.log(`[shell] $ ${command}`);
  const res = spawnSync("bash", ["-euo", "pipefail", "-c", command], { cwd, env, stdio: "inherit" });
  if (res.status !== 0) throw new Error(`Command failed (exit ${res.status}): ${command}`);
};

const defaultCapture: ShellCaptureFn = (command, { cwd = process.cwd(), env = process.env } = {}) =>
  execSync(command, { cwd, env, encoding: "utf8", maxBuffer: SHELL_CAPTURE_MAX_BUFFER_BYTES }).trim();

/** Stateless shell execution helper; `runFn` / `captureFn` are injectable for tests. */
export class ShellExecutor implements IShellExecutor {
  private readonly runFn: ShellRunFn;
  private readonly captureFn: ShellCaptureFn;

  constructor(deps: { runFn?: ShellRunFn; captureFn?: ShellCaptureFn } = {}) {
    this.runFn = deps.runFn ?? defaultRun;
    this.captureFn = deps.captureFn ?? defaultCapture;
  }

  run(command: string, options?: ShellOptions): void { this.runFn(command, options); }

  capture(command: string, options?: ShellOptions): string { return this.captureFn(command, options); }

  setupPackageManager(input: PackageManagerSetupInput): void {
    const env: NodeJS.ProcessEnv = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" };
    for (const cmd of buildSetupCommands(input)) this.runFn(cmd, { env });
  }

  /**
   * Runs lint/typecheck/build/test in order. With `restoreFormatterChanges`, tracked files that were unchanged
   * vs HEAD before the gates but modified by them (e.g. formatters) are restored via `git checkout`.
   */
  runQualityGates(commands: Partial<RepoCommandsDto>, options: { restoreFormatterChanges?: boolean } = {}): void {
    const before = options.restoreFormatterChanges ? toPathSet(this.captureFn(CHANGED_TRACKED_FILES_COMMAND)) : null;
    for (const cmd of QUALITY_GATE_KEYS.map((key) => String(commands[key] ?? "").trim())) if (cmd) this.runFn(cmd);
    if (!before) return;
    const touched = [...toPathSet(this.captureFn(CHANGED_TRACKED_FILES_COMMAND))].filter((p) => !before.has(p));
    if (touched.length > 0) this.runFn(`git checkout -- ${touched.map((p) => JSON.stringify(p)).join(" ")}`);
  }
}
