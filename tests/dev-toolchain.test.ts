import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = join(import.meta.dirname, "..");

const readText = (...segments: string[]): string =>
  readFileSync(join(REPO_ROOT, ...segments), "utf8");

const readJson = <T>(...segments: string[]): T =>
  JSON.parse(readText(...segments)) as T;

describe("Issue #206 dev toolchain regression (pnpm + Biome + CI)", () => {
  it("pins pnpm@10.11.0 and defines lint/typecheck/test scripts in package.json", () => {
    const pkg = readJson<{
      packageManager?: string;
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
    }>("package.json");

    assert.equal(pkg.packageManager, "pnpm@10.11.0");
    assert.deepEqual(
      {
        lint: pkg.scripts?.lint,
        "lint:unsafe": pkg.scripts?.["lint:unsafe"],
        "lint:check": pkg.scripts?.["lint:check"],
        typecheck: pkg.scripts?.typecheck,
        test: pkg.scripts?.test,
      },
      {
        lint: "biome check --write . && biome format --write .",
        "lint:unsafe":
          "biome check --write --unsafe . && biome format --write .",
        "lint:check": "biome check .",
        typecheck: "tsc --noEmit",
        test: "node --import tsx --test tests/*.test.ts",
      },
    );
    assert.ok(
      typeof pkg.devDependencies?.["@biomejs/biome"] === "string",
      "devDependencies must include @biomejs/biome",
    );
  });

  it("uses pnpm-lock.yaml and has no package-lock.json", () => {
    assert.equal(existsSync(join(REPO_ROOT, "pnpm-lock.yaml")), true);
    assert.equal(existsSync(join(REPO_ROOT, "package-lock.json")), false);
  });

  it("configures biome.json for decorators, 2-space indent, VCS ignore and organizeImports", () => {
    const biome = readJson<{
      javascript?: { parser?: { unsafeParameterDecoratorsEnabled?: boolean } };
      formatter?: { indentStyle?: string; indentWidth?: number };
      vcs?: { useIgnoreFile?: boolean };
      assist?: { actions?: { source?: { organizeImports?: string } } };
    }>("biome.json");

    assert.equal(
      biome.javascript?.parser?.unsafeParameterDecoratorsEnabled,
      true,
    );
    assert.equal(biome.formatter?.indentStyle, "space");
    assert.equal(biome.formatter?.indentWidth, 2);
    assert.equal(biome.vcs?.useIgnoreFile, true);
    assert.equal(biome.assist?.actions?.source?.organizeImports, "on");
  });

  it("runs frozen install, lint:check, typecheck and test in .github/workflows/ci.yml", () => {
    const ciPath = join(REPO_ROOT, ".github", "workflows", "ci.yml");
    assert.equal(existsSync(ciPath), true, "ci.yml must exist");
    const ci = readFileSync(ciPath, "utf8");
    for (const command of [
      "pnpm install --frozen-lockfile",
      "pnpm lint:check",
      "pnpm typecheck",
      "pnpm test",
    ]) {
      assert.ok(ci.includes(command), `ci.yml must contain "${command}"`);
    }
  });

  it("uses pnpm commands and disables lint in .github/ai-loop.config.json", () => {
    const config = readJson<{
      packageManager?: string;
      commands?: Record<string, string>;
    }>(".github", "ai-loop.config.json");

    assert.match(String(config.packageManager), /^pnpm(@|$)/);
    assert.match(String(config.commands?.install), /^pnpm install\b/);
    assert.match(String(config.commands?.typecheck), /^pnpm\b.*typecheck/);
    assert.match(String(config.commands?.test), /^pnpm\b.*test/);
    assert.equal(config.commands?.lint, "");
  });

  it("references pnpm-lock.yaml in engine dependency install of all 9 reusable-*.yml", () => {
    const workflowsDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(workflowsDir)
      .filter((f) => f.startsWith("reusable-") && f.endsWith(".yml"))
      .sort();
    assert.equal(reusableFiles.length, 9);

    for (const file of reusableFiles) {
      const content = readFileSync(join(workflowsDir, file), "utf8");
      assert.match(
        content,
        /Install AI Loop Engine Dependencies/,
        `${file} must install engine dependencies`,
      );
      assert.ok(
        content.includes("pnpm-lock.yaml"),
        `${file} must reference pnpm-lock.yaml`,
      );
    }
  });

  it("documents pnpm typecheck and pnpm test in CLAUDE.md", () => {
    const claudeMd = readText("CLAUDE.md");
    assert.ok(claudeMd.includes("pnpm typecheck"));
    assert.ok(claudeMd.includes("pnpm test"));
  });

  it("documents pnpm lint and pnpm lint:check as required quality gates in CLAUDE.md (Issue #227)", () => {
    const claudeMd = readText("CLAUDE.md");
    const section = claudeMd.slice(
      claudeMd.indexOf("## 1. 必須品質ゲートコマンド"),
      claudeMd.indexOf("## 2."),
    );
    assert.ok(section.length > 0, "CLAUDE.md must have section 1");
    assert.match(section, /^pnpm lint\s+#/m);
    assert.match(section, /^pnpm lint:check\s+#/m);
    assert.ok(
      !claudeMd.includes("Lint は実行しません"),
      "CLAUDE.md must not state that lint is skipped",
    );
  });
});
