import assert from "node:assert/strict";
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
