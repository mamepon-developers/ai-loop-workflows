#!/usr/bin/env node
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { loadRepoConfig } from "../core/config-loader.ts";
import { DEFAULT_CONFIG_PATH } from "../core/constants.ts";
import { shCapture } from "../core/shell-runner.ts";
import {
  formatGitHubActionsOutputs,
  formatIsoWeekBucket,
  resolvePackageManagerCache,
  resolvePackageManagerStorePaths,
} from "../policies/cache-policy.ts";

const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
let packageManager: string | undefined;
try {
  packageManager = loadRepoConfig(configPath).packageManager;
} catch {
  packageManager = undefined;
}

const homeDir = homedir();
const platform = process.platform;
const nodeMajor = process.versions.node.split(".")[0] || "24";
const claudePrefix = `${homeDir}/.cache/ai-loop/claude-cli`;
const claudeKey = `ai-loop-claude-cli-${platform}-${process.arch}-node${nodeMajor}-${formatIsoWeekBucket()}`;

const pmDecision = resolvePackageManagerCache((p) => existsSync(p), packageManager);
const outputs: Record<string, string> = {
  "claude-enabled": "true",
  "claude-prefix": claudePrefix,
  "claude-key": claudeKey,
  "pm-enabled": "false",
  "pm-paths": "",
  "pm-key": "",
  "pm-restore-key": "",
};

if (pmDecision.cache && pmDecision.cacheDependencyPath) {
  const hash = createHash("sha256")
    .update(readFileSync(pmDecision.cacheDependencyPath))
    .digest("hex");
  let npmCacheDir: string | undefined;
  if (pmDecision.cache === "npm") {
    try {
      npmCacheDir = shCapture("npm config get cache");
    } catch {
      npmCacheDir = undefined;
    }
  }
  const storePaths = resolvePackageManagerStorePaths(pmDecision.cache, {
    homeDir,
    platform,
    npmCacheDir,
    pnpmHome: process.env.PNPM_HOME,
  });
  outputs["pm-enabled"] = "true";
  outputs["pm-paths"] = storePaths.join("\n");
  outputs["pm-key"] = `ai-loop-pm-${platform}-${pmDecision.cache}-${hash}`;
  outputs["pm-restore-key"] = `ai-loop-pm-${platform}-${pmDecision.cache}-`;
}

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, formatGitHubActionsOutputs(outputs), "utf8");
}
console.log(
  `[resolve-cache] claude=${claudeKey} pm=${pmDecision.cache || "none"} (${pmDecision.cacheDependencyPath || "no-lockfile"})`,
);
