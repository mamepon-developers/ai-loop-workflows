import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DEFAULT_CONFIG, normalizeConfig } from "../src/core/config-loader.ts";
import {
  CLAUDE_MAX_TURNS,
  DEFAULT_AI_LABEL,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
  LABEL_STATUS_PROJECT,
  MAX_INLINE_DIFF_HUNK_CHARS,
  MAX_PROMPT_DIFF_CHARS,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_DECOMPOSED_MARKER,
  SPEC_GENERATED_MARKER,
} from "../src/core/constants.ts";
import {
  PR_SECTION_END,
  PR_SECTION_START,
} from "../src/core/template-engine.ts";
import {
  PROJECT_DECOMPOSED_MARKER as POLICY_PROJECT_DECOMPOSED_MARKER,
  SPEC_GENERATED_MARKER as POLICY_SPEC_MARKER,
} from "../src/policies/risk-policy.ts";

describe("constants module integrity & backward-compatible re-exports", () => {
  it("defines all 19 standard workflow labels in LABEL_COLORS (including status:project)", () => {
    assert.equal(Object.keys(LABEL_COLORS).length, 19);
    assert.ok(LABEL_COLORS[DEFAULT_AI_LABEL]);
    assert.ok(LABEL_COLORS[LABEL_STATUS_PROJECT]);
    assert.ok(LABEL_COLORS["status:backlog"]);
    assert.ok(LABEL_COLORS["auto-release:eligible"]);
    assert.ok(LABEL_COLORS["auto-release:blocked"]);
  });

  it("keeps DEFAULT_CONFIG thresholds and 8 statuses synchronized with named constants", () => {
    assert.equal(DEFAULT_CONFIG.aiLabel, DEFAULT_AI_LABEL);
    assert.equal(DEFAULT_CONFIG.board.statuses.project, "Project");
    assert.equal(normalizeConfig({}).board.statuses.project, "Project");
    assert.equal(
      DEFAULT_CONFIG.guardrails.maxChangedFiles,
      DEFAULT_MAX_CHANGED_FILES,
    );
    assert.equal(
      DEFAULT_CONFIG.guardrails.maxChangedLines,
      DEFAULT_MAX_CHANGED_LINES,
    );
    assert.equal(
      DEFAULT_CONFIG.guardrails.maxReviewIterations,
      DEFAULT_MAX_REVIEW_ITERATIONS,
    );
    assert.equal(
      DEFAULT_CONFIG.loop.maxOpenAiBacklogIssues,
      DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
    );
  });

  it("preserves marker re-exports and positive prompt/turn limits", () => {
    assert.equal(POLICY_SPEC_MARKER, SPEC_GENERATED_MARKER);
    assert.equal(POLICY_PROJECT_DECOMPOSED_MARKER, PROJECT_DECOMPOSED_MARKER);
    assert.equal(PR_SECTION_START, PR_SECTION_START_MARKER);
    assert.equal(PR_SECTION_END, PR_SECTION_END_MARKER);
    assert.ok(MAX_PROMPT_DIFF_CHARS > 0);
    assert.ok(MAX_INLINE_DIFF_HUNK_CHARS > 0);
    assert.ok(CLAUDE_MAX_TURNS.PROJECT_DECOMPOSER > 0);
    assert.ok(CLAUDE_MAX_TURNS.IMPLEMENTER >= CLAUDE_MAX_TURNS.REVIEW_JUDGE);
  });
});

describe("standard label definitions stay in sync across constants, setup-labels.sh, and README", () => {
  const repoRoot = join(import.meta.dirname, "..");
  const readRepoFile = (rel: string): string =>
    readFileSync(join(repoRoot, rel), "utf8");

  it("defines LABEL_DESCRIPTIONS with exactly the same 19 keys as LABEL_COLORS", () => {
    const descKeys = Object.keys(LABEL_DESCRIPTIONS).sort();
    const colorKeys = Object.keys(LABEL_COLORS).sort();
    assert.equal(descKeys.length, 19);
    assert.deepEqual(descKeys, colorKeys);
    for (const key of descKeys) {
      assert.ok(LABEL_DESCRIPTIONS[key].length > 0, `empty description: ${key}`);
    }
    assert.equal(
      LABEL_DESCRIPTIONS["status:ready"],
      "Kanban Status: Ready (Blue - triggers AI Implementer)",
    );
  });

  it("matches the starter setup-labels.sh create_label entries (name, color, description)", () => {
    const script = readRepoFile(
      "templates/caller-repo/.github/scripts/setup-labels.sh",
    );
    const pattern = /^create_label\s+"([^"]+)"\s+"([0-9a-fA-F]{6})"\s+"([^"]*)"\s*$/gm;
    const entries = [...script.matchAll(pattern)].map((m) => ({
      name: m[1],
      color: m[2],
      desc: m[3],
    }));
    const rawLines = script
      .split("\n")
      .filter((line) => /^create_label\s/.test(line));
    assert.equal(rawLines.length, 19);
    assert.equal(entries.length, 19);
    assert.deepEqual(
      entries.map((e) => e.name).sort(),
      Object.keys(LABEL_COLORS).sort(),
    );
    for (const { name, color, desc } of entries) {
      assert.equal(color, LABEL_COLORS[name], `color mismatch: ${name}`);
      assert.equal(desc, LABEL_DESCRIPTIONS[name], `description mismatch: ${name}`);
    }
  });

  it("lists all 19 labels in the always-visible README table with matching colors", () => {
    const readme = readRepoFile("README.md");
    const stepStart = readme.indexOf("### Step 3. ラベルとカンバンの作成");
    const stepEnd = readme.indexOf("### Step 4.", stepStart);
    assert.ok(stepStart >= 0 && stepEnd > stepStart);
    const step3 = readme.slice(stepStart, stepEnd);
    assert.ok(!step3.includes("<details>"), "label table must not be collapsed");
    assert.match(step3, /付与者（👤\/🤖）/);
    assert.match(step3, /主な付与タイミング・ワークフロー/);

    const rows = step3.split("\n").filter((line) => line.startsWith("|"));
    for (const [name, color] of Object.entries(LABEL_COLORS)) {
      const row = rows.find((line) => line.includes(`| \`${name}\` |`));
      assert.ok(row, `README table row missing for ${name}`);
      assert.ok(row.includes(`\`#${color}\``), `README color mismatch for ${name}`);
      const cells = row.split("|").slice(1, -1).map((c) => c.trim());
      assert.equal(cells.length, 6, `unexpected column count for ${name}`);
      assert.ok(cells[3].length > 0, `assignee missing for ${name}`);
      assert.ok(cells[4].length > 0, `timing missing for ${name}`);
    }
  });
});
