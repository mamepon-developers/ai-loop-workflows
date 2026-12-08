import { injectable } from "inversify";
import { CLAUDE_CLI_CACHE_DIR_SUFFIX } from "../../../core/entities/constants/index.ts";
import type {
  CachePlanInputDto,
  ClaudeCliInstallPlanDto,
  ICacheLogic,
  PackageManagerCacheDecisionDto,
  PackageManagerCacheName,
  StorePathsOptionsDto,
} from "../interfaces/ICacheLogic.ts";

const LOCKFILES: ReadonlyArray<{
  readonly manager: PackageManagerCacheName;
  readonly lockfile: string;
}> = [
  { manager: "pnpm", lockfile: "pnpm-lock.yaml" },
  { manager: "yarn", lockfile: "yarn.lock" },
  { manager: "npm", lockfile: "package-lock.json" },
];

@injectable()
export class CacheLogic implements ICacheLogic {
  resolvePackageManagerCache(
    existingLockfiles: readonly string[],
    packageManager?: string,
  ): PackageManagerCacheDecisionDto {
    const present = new Set(existingLockfiles);
    const preferred = String(packageManager ?? "")
      .trim()
      .toLowerCase()
      .split("@")[0];
    const sorted = [...LOCKFILES].sort(
      (a, b) =>
        Number(b.manager === preferred) - Number(a.manager === preferred),
    );
    const hit = sorted.find((c) => present.has(c.lockfile));
    return hit
      ? { cache: hit.manager, cacheDependencyPath: hit.lockfile }
      : { cache: "", cacheDependencyPath: "" };
  }

  planClaudeCliInstall(input: {
    readonly claudeOnPath: boolean;
    readonly prefix?: string;
    readonly cachedBinaryExists: boolean;
    readonly packageName: string;
  }): ClaudeCliInstallPlanDto {
    if (input.claudeOnPath) return { action: "skip" };
    const prefix = String(input.prefix ?? "")
      .trim()
      .replace(/\/+$/, "");
    if (!prefix)
      return {
        action: "install",
        command: `npm install -g ${input.packageName}`,
      };
    const binDir = `${prefix}/bin`;
    return input.cachedBinaryExists
      ? { action: "use-cache", binDir }
      : {
          action: "install",
          command: `npm install -g --prefix "${prefix}" ${input.packageName}`,
          binDir,
        };
  }

  formatIsoWeekBucket(date: Date = new Date()): string {
    const d = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    const week = Math.ceil(
      ((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7,
    );
    return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
  }

  resolvePackageManagerStorePaths(
    manager: PackageManagerCacheName,
    {
      homeDir,
      platform = "linux",
      npmCacheDir,
      pnpmHome,
    }: StorePathsOptionsDto,
  ): readonly string[] {
    if (manager === "npm") return [npmCacheDir?.trim() || `${homeDir}/.npm`];
    const corepack = `${homeDir}/.cache/node/corepack`;
    if (manager === "pnpm") {
      const def =
        platform === "darwin"
          ? `${homeDir}/Library/pnpm/store`
          : `${homeDir}/.local/share/pnpm/store`;
      return [
        ...new Set([
          ...(pnpmHome?.trim()
            ? [`${pnpmHome.trim().replace(/\/+$/, "")}/store`]
            : []),
          def,
          corepack,
        ]),
      ];
    }
    return [`${homeDir}/.yarn/berry/cache`, `${homeDir}/.cache/yarn`, corepack];
  }

  computeCacheOutputs(
    input: CachePlanInputDto,
  ): Readonly<Record<string, string>> {
    const base = {
      "claude-enabled": "true",
      "claude-prefix": `${input.homeDir}${CLAUDE_CLI_CACHE_DIR_SUFFIX}`,
      "claude-key": `ai-loop-claude-cli-${input.platform}-${input.arch}-node${input.nodeMajor || "24"}-${this.formatIsoWeekBucket(input.date)}`,
    };
    const pm = this.resolvePackageManagerCache(
      input.existingLockfiles,
      input.packageManager,
    );
    if (!pm.cache || !pm.cacheDependencyPath || !input.lockfileHash)
      return {
        ...base,
        "pm-enabled": "false",
        "pm-paths": "",
        "pm-key": "",
        "pm-restore-key": "",
      };
    return {
      ...base,
      "pm-enabled": "true",
      "pm-paths": this.resolvePackageManagerStorePaths(pm.cache, input).join(
        "\n",
      ),
      "pm-key": `ai-loop-pm-${input.platform}-${pm.cache}-${input.lockfileHash}`,
      "pm-restore-key": `ai-loop-pm-${input.platform}-${pm.cache}-`,
    };
  }
}
