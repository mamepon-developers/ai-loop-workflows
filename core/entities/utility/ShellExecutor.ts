import { execSync, spawnSync } from "node:child_process";
import {
  COREPACK_NPM_PACKAGE,
  SHELL_CAPTURE_MAX_BUFFER_BYTES,
} from "../constants/index.ts";
import type { RepoCommandsDto } from "../dto/index.ts";
import {
  sanitizeEnvForUntrusted,
  snapshotGitConfig,
  warnRestoredGitPaths,
} from "./UntrustedExecution.ts";

export type ShellOptions = { cwd?: string; env?: NodeJS.ProcessEnv };
export type ShellRunFn = (command: string, options?: ShellOptions) => void;
export type ShellCaptureFn = (
  command: string,
  options?: ShellOptions,
) => string;
export type PackageManagerSetupInput = {
  packageManager?: string;
  commands: Partial<RepoCommandsDto>;
};

export interface IShellExecutor {
  run(command: string, options?: ShellOptions): void;
  capture(command: string, options?: ShellOptions): string;
  /**
   * AI が生成・変更したコードを実行し得るコマンド（smoke test / build 等）を、機微な環境変数を除去した
   * 環境で実行し、終了後に Git 設定・フックの改ざんを元に戻す。
   */
  runUntrusted(command: string, options?: { cwd?: string }): void;
  setupPackageManager(
    input: PackageManagerSetupInput,
    options?: { cwd?: string },
  ): void;
  runQualityGates(
    commands: Partial<RepoCommandsDto>,
    options?: { restoreFormatterChanges?: boolean; cwd?: string },
  ): void;
}

const QUALITY_GATE_KEYS = ["lint", "typecheck", "build", "test"] as const;

export function usesCorepack(packageManager?: string): boolean {
  const name =
    String(packageManager ?? "")
      .trim()
      .toLowerCase()
      .split("@")[0] ?? "";
  return name !== "" && name !== "npm";
}

/** POSIX single-quote escaping: disables `$`, backtick and glob expansion in `bash -c`. */
export const shellQuote = (value: string): string =>
  `'${value.replace(/'/g, "'\\''")}'`;

export function buildSetupCommands(input: PackageManagerSetupInput): string[] {
  const cmds: string[] = [];
  if (usesCorepack(input.packageManager))
    cmds.push(
      `npm install -g ${COREPACK_NPM_PACKAGE}`,
      "corepack enable",
      `corepack prepare ${shellQuote(String(input.packageManager))} --activate`,
    );
  const install = String(input.commands.install ?? "").trim();
  if (install) cmds.push(install);
  return cmds;
}

/**
 * リポジトリ（PR ブランチ）のコードを実行する子プロセス向けの環境変数。
 * `sanitizeEnvForUntrusted` に加え、Anthropic / 各種 API キー（`*_API_KEY`, `*_ACCESS_KEY`）も除去する
 * （Claude 起動時のみ必要な `ANTHROPIC_API_KEY` を品質ゲート・install・smoke test へ渡さない）。
 */
const REPO_CODE_EXTRA_SENSITIVE_PATTERN = /(?:^|_)(?:API_KEY|ACCESS_KEY)$/i;
function sanitizeEnvForRepoCode(
  env: NodeJS.ProcessEnv,
  keep: readonly string[] = [],
): NodeJS.ProcessEnv {
  const base = sanitizeEnvForUntrusted(env, keep);
  for (const k of Object.keys(base))
    if (!keep.includes(k) && REPO_CODE_EXTRA_SENSITIVE_PATTERN.test(k))
      delete base[k];
  return base;
}

const INSTALL_ENV_KEEP = ["NPM_TOKEN", "NODE_AUTH_TOKEN"] as const;
const CHANGED_TRACKED_FILES_COMMAND = "git diff --name-only HEAD";
const toPathSet = (output: string): Set<string> =>
  new Set(
    output
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
  );

const defaultRun: ShellRunFn = (
  command,
  { cwd = process.cwd(), env = process.env } = {},
) => {
  console.log(`[shell] $ ${command}`);
  const res = spawnSync("bash", ["-euo", "pipefail", "-c", command], {
    cwd,
    env,
    stdio: "inherit",
  });
  if (res.status !== 0)
    throw new Error(`Command failed (exit ${res.status}): ${command}`);
};

const defaultCapture: ShellCaptureFn = (
  command,
  { cwd = process.cwd(), env = process.env } = {},
) =>
  execSync(command, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: SHELL_CAPTURE_MAX_BUFFER_BYTES,
  }).trim();

/** Stateless shell execution helper; `runFn` / `captureFn` are injectable for tests. */
export class ShellExecutor implements IShellExecutor {
  private readonly runFn: ShellRunFn;
  private readonly captureFn: ShellCaptureFn;

  constructor(deps: { runFn?: ShellRunFn; captureFn?: ShellCaptureFn } = {}) {
    this.runFn = deps.runFn ?? defaultRun;
    this.captureFn = deps.captureFn ?? defaultCapture;
  }

  run(command: string, options?: ShellOptions): void {
    this.runFn(command, options);
  }
  capture(command: string, options?: ShellOptions): string {
    return this.captureFn(command, options);
  }
  runUntrusted(command: string, { cwd }: { cwd?: string } = {}): void {
    const guard = snapshotGitConfig(cwd ?? process.cwd());
    try {
      this.runFn(command, { cwd, env: sanitizeEnvForRepoCode(process.env) });
    } finally {
      warnRestoredGitPaths("shell", guard.restore());
    }
  }
  setupPackageManager(
    input: PackageManagerSetupInput,
    { cwd }: { cwd?: string } = {},
  ): void {
    // `install` はリポジトリ（PR ブランチ）の lifecycle スクリプトを実行し得るため、
    // GitHub トークン等を除去した環境で実行する。プライベートレジストリ用トークンのみ引き継ぐ。
    const env: NodeJS.ProcessEnv = {
      ...sanitizeEnvForRepoCode(process.env, INSTALL_ENV_KEEP),
      COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
    };
    for (const cmd of buildSetupCommands(input)) this.runFn(cmd, { cwd, env });
  }

  /** Runs lint/typecheck/build/test; `restoreFormatterChanges` reverts tracked files newly modified by the gates (formatters). */
  runQualityGates(
    commands: Partial<RepoCommandsDto>,
    options: { restoreFormatterChanges?: boolean; cwd?: string } = {},
  ): void {
    const opts: ShellOptions = { cwd: options.cwd };
    const before = options.restoreFormatterChanges
      ? toPathSet(this.captureFn(CHANGED_TRACKED_FILES_COMMAND, opts))
      : null;
    // 品質ゲートは AI が書いたコード（テスト等）を実行するため、トークン類を除去した環境で実行し、
    // 終了後に Git 設定・フックの改ざん（後続の git commit / push での任意コード実行）を元に戻す。
    const gateOpts: ShellOptions = {
      cwd: options.cwd,
      env: sanitizeEnvForRepoCode(process.env),
    };
    const guard = snapshotGitConfig(options.cwd ?? process.cwd());
    try {
      for (const cmd of QUALITY_GATE_KEYS.map((key) =>
        String(commands[key] ?? "").trim(),
      ))
        if (cmd) this.runFn(cmd, gateOpts);
    } finally {
      warnRestoredGitPaths("quality-gates", guard.restore());
    }
    if (!before) return;
    const touched = [
      ...toPathSet(this.captureFn(CHANGED_TRACKED_FILES_COMMAND, opts)),
    ].filter((p) => !before.has(p));
    if (touched.length > 0)
      this.runFn(`git checkout -- ${touched.map(shellQuote).join(" ")}`, opts);
  }
}
