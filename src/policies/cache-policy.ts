import { PACKAGE_MANAGER_LOCKFILES } from "../core/constants.ts";

export type PackageManagerCacheName = "pnpm" | "yarn" | "npm";

export interface PackageManagerCacheDecision {
  /** actions/setup-node の `cache` 入力値。ロックファイルが無い場合は空文字（キャッシュ無効） */
  cache: PackageManagerCacheName | "";
  /** actions/setup-node の `cache-dependency-path` 入力値 */
  cacheDependencyPath: string;
}

/**
 * 呼び出し元リポジトリに存在するロックファイルからパッケージマネージャキャッシュ設定を決定する。
 * `packageManager` 設定と一致するロックファイルを優先し、無ければ既定の優先順で選ぶ。
 * ロックファイルが一つも無い場合はキャッシュを無効化する（エラーにしない）。
 */
export function resolvePackageManagerCache(
  fileExists: (relativePath: string) => boolean,
  packageManager?: string,
): PackageManagerCacheDecision {
  const preferred = String(packageManager ?? "")
    .trim()
    .toLowerCase()
    .split("@")[0];
  const candidates = [...PACKAGE_MANAGER_LOCKFILES].sort(
    (a, b) => Number(b.manager === preferred) - Number(a.manager === preferred),
  );
  for (const { manager, lockfile } of candidates) {
    if (fileExists(lockfile)) {
      return { cache: manager, cacheDependencyPath: lockfile };
    }
  }
  return { cache: "", cacheDependencyPath: "" };
}

export type ClaudeCliInstallPlan =
  | { action: "skip" }
  | { action: "use-cache"; binDir: string }
  | { action: "install"; command: string; binDir?: string };

/**
 * Claude Code CLI のセットアップ方法を判定する。
 * - 既に PATH 上にある場合はスキップ
 * - キャッシュ用 prefix が指定され、そこにバイナリが存在すればキャッシュヒットとして再インストールを省略
 * - それ以外は（prefix 指定時はその prefix へ）従来通り npm でグローバルインストール
 */
export function planClaudeCliInstall(input: {
  claudeOnPath: boolean;
  prefix?: string;
  cachedBinaryExists: boolean;
  packageName: string;
}): ClaudeCliInstallPlan {
  if (input.claudeOnPath) return { action: "skip" };
  const prefix = String(input.prefix ?? "").trim().replace(/\/+$/, "");
  if (!prefix) {
    return { action: "install", command: `npm install -g ${input.packageName}` };
  }
  const binDir = `${prefix}/bin`;
  if (input.cachedBinaryExists) return { action: "use-cache", binDir };
  return {
    action: "install",
    command: `npm install -g --prefix "${prefix}" ${input.packageName}`,
    binDir,
  };
}
