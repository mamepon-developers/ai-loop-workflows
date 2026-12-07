export type PackageManagerCacheName = "pnpm" | "yarn" | "npm";
export type PackageManagerCacheDecisionDto = {
  readonly cache: PackageManagerCacheName | "";
  readonly cacheDependencyPath: string;
};
export type ClaudeCliInstallPlanDto =
  | { readonly action: "skip" }
  | { readonly action: "use-cache"; readonly binDir: string }
  | {
      readonly action: "install";
      readonly command: string;
      readonly binDir?: string;
    };
export type StorePathsOptionsDto = {
  readonly homeDir: string;
  readonly platform?: string;
  readonly npmCacheDir?: string;
  readonly pnpmHome?: string;
};
export interface CachePlanInputDto extends StorePathsOptionsDto {
  readonly existingLockfiles: readonly string[];
  readonly packageManager?: string;
  readonly lockfileHash?: string;
  readonly platform: string;
  readonly arch: string;
  readonly nodeMajor: string;
  readonly date?: Date;
}
export interface ICacheLogic {
  resolvePackageManagerCache(
    existingLockfiles: readonly string[],
    packageManager?: string,
  ): PackageManagerCacheDecisionDto;
  planClaudeCliInstall(input: {
    readonly claudeOnPath: boolean;
    readonly prefix?: string;
    readonly cachedBinaryExists: boolean;
    readonly packageName: string;
  }): ClaudeCliInstallPlanDto;
  formatIsoWeekBucket(date?: Date): string;
  resolvePackageManagerStorePaths(
    manager: PackageManagerCacheName,
    options: StorePathsOptionsDto,
  ): readonly string[];
  computeCacheOutputs(
    input: CachePlanInputDto,
  ): Readonly<Record<string, string>>;
}
