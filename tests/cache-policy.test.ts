import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLAUDE_CLI_NPM_PACKAGE, CLAUDE_CLI_PREFIX_ENV } from "../src/core/constants.ts";
import { ensureClaudeCliInstalled } from "../src/core/shell-runner.ts";
import {
  planClaudeCliInstall,
  resolvePackageManagerCache,
} from "../src/policies/cache-policy.ts";

const existsOnly =
  (...files: string[]) =>
  (path: string) =>
    files.includes(path);

describe("resolvePackageManagerCache", () => {
  it("enables pnpm cache when pnpm-lock.yaml exists", () => {
    assert.deepEqual(resolvePackageManagerCache(existsOnly("pnpm-lock.yaml")), {
      cache: "pnpm",
      cacheDependencyPath: "pnpm-lock.yaml",
    });
  });

  it("enables npm cache when package-lock.json exists", () => {
    assert.deepEqual(resolvePackageManagerCache(existsOnly("package-lock.json"), "npm"), {
      cache: "npm",
      cacheDependencyPath: "package-lock.json",
    });
  });

  it("prefers the lockfile matching the configured packageManager", () => {
    const exists = existsOnly("pnpm-lock.yaml", "package-lock.json");
    assert.equal(resolvePackageManagerCache(exists, "npm@10.9.0").cache, "npm");
    assert.equal(resolvePackageManagerCache(exists, "pnpm@10.11.0").cache, "pnpm");
    assert.equal(resolvePackageManagerCache(exists).cache, "pnpm");
  });

  it("disables cache without error when no lockfile exists", () => {
    assert.deepEqual(resolvePackageManagerCache(existsOnly(), "pnpm"), {
      cache: "",
      cacheDependencyPath: "",
    });
  });
});

describe("planClaudeCliInstall", () => {
  const pkg = CLAUDE_CLI_NPM_PACKAGE;

  it("skips when claude is already on PATH", () => {
    assert.deepEqual(
      planClaudeCliInstall({ claudeOnPath: true, prefix: "/c", cachedBinaryExists: true, packageName: pkg }),
      { action: "skip" },
    );
  });

  it("falls back to the legacy global install when no prefix is configured", () => {
    assert.deepEqual(
      planClaudeCliInstall({ claudeOnPath: false, prefix: " ", cachedBinaryExists: false, packageName: pkg }),
      { action: "install", command: `npm install -g ${pkg}` },
    );
  });

  it("uses the cached binary on cache hit", () => {
    assert.deepEqual(
      planClaudeCliInstall({ claudeOnPath: false, prefix: "/tmp/cli/", cachedBinaryExists: true, packageName: pkg }),
      { action: "use-cache", binDir: "/tmp/cli/bin" },
    );
  });

  it("installs into the prefix on cache miss", () => {
    assert.deepEqual(
      planClaudeCliInstall({ claudeOnPath: false, prefix: "/tmp/cli", cachedBinaryExists: false, packageName: pkg }),
      { action: "install", command: `npm install -g --prefix "/tmp/cli" ${pkg}`, binDir: "/tmp/cli/bin" },
    );
  });
});

describe("ensureClaudeCliInstalled", () => {
  it("does not reinstall on cache hit and prepends the cached bin dir to PATH", () => {
    const executed: string[] = [];
    const env: NodeJS.ProcessEnv = { [CLAUDE_CLI_PREFIX_ENV]: "/cache/claude", PATH: "/usr/bin" };
    ensureClaudeCliInstalled({
      env,
      isOnPath: () => false,
      fileExists: (p) => p === "/cache/claude/bin/claude",
      runCommand: (c) => executed.push(c),
    });
    assert.deepEqual(executed, []);
    assert.equal(env.PATH, "/cache/claude/bin:/usr/bin");
  });

  it("installs into the prefix on cache miss", () => {
    const executed: string[] = [];
    const env: NodeJS.ProcessEnv = { [CLAUDE_CLI_PREFIX_ENV]: "/cache/claude", PATH: "/usr/bin" };
    ensureClaudeCliInstalled({
      env,
      isOnPath: () => false,
      fileExists: () => false,
      runCommand: (c) => executed.push(c),
    });
    assert.deepEqual(executed, [`npm install -g --prefix "/cache/claude" ${CLAUDE_CLI_NPM_PACKAGE}`]);
    assert.equal(env.PATH, "/cache/claude/bin:/usr/bin");
  });

  it("keeps the legacy behavior when no prefix is configured", () => {
    const executed: string[] = [];
    const env: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    ensureClaudeCliInstalled({
      env,
      isOnPath: () => false,
      fileExists: () => false,
      runCommand: (c) => executed.push(c),
    });
    assert.deepEqual(executed, [`npm install -g ${CLAUDE_CLI_NPM_PACKAGE}`]);
    assert.equal(env.PATH, "/usr/bin");
  });
});
