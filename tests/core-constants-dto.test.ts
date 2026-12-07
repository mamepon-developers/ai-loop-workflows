import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as coreConstants from "../core/entities/constants/index.ts";
import * as srcConstants from "../src/core/constants.ts";
import { BranchName, IssueNumber, KanbanStatus, LabelName, PullRequestNumber, RepositorySlug, RiskImpact, RiskSeverity } from "../core/entities/vo/index.ts";
import type { AiLoopConfigDto, IssueContextDto, ParentProjectHierarchyDto, PullRequestContextDto, ReviewGateVerdictDto } from "../core/entities/dto/index.ts";

const ROOT = join(import.meta.dirname, "..");
const CONSTANTS_DIR = join(ROOT, "core", "entities", "constants");

test("core/entities/constants does not depend on src/", () => {
  for (const file of readdirSync(CONSTANTS_DIR)) {
    assert.doesNotMatch(readFileSync(join(CONSTANTS_DIR, file), "utf8"), /from\s+["'][^"']*\/src\//, file);
  }
});

test("every core constant exactly matches the same-named export in src/core/constants.ts", () => {
  const src = srcConstants as Record<string, unknown>;
  assert.ok(Object.keys(coreConstants).length > 0);
  for (const [name, value] of Object.entries(coreConstants)) {
    assert.ok(name in src, `${name} missing from src/core/constants.ts`);
    assert.deepEqual(value, src[name], name);
  }
});

test("core labels and guardrail defaults match src (19 labels, 12 files / 400 lines / 3 iterations)", () => {
  assert.equal(Object.keys(coreConstants.LABEL_COLORS).length, 19);
  assert.deepEqual(coreConstants.LABEL_COLORS, srcConstants.LABEL_COLORS);
  assert.deepEqual(coreConstants.LABEL_DESCRIPTIONS, srcConstants.LABEL_DESCRIPTIONS);
  assert.deepEqual(coreConstants.AUTOMATED_SYSTEM_COMMENT_PREFIXES, srcConstants.AUTOMATED_SYSTEM_COMMENT_PREFIXES);
  const thresholds = (c: typeof srcConstants | typeof coreConstants) => [c.DEFAULT_MAX_CHANGED_FILES, c.DEFAULT_MAX_CHANGED_LINES, c.DEFAULT_MAX_REVIEW_ITERATIONS];
  assert.deepEqual(thresholds(coreConstants), thresholds(srcConstants));
  assert.deepEqual(thresholds(coreConstants), [12, 400, 3]);
  assert.deepEqual(coreConstants.CLAUDE_MAX_TURNS, srcConstants.CLAUDE_MAX_TURNS);
});

test("context and decision DTOs are built from value objects", () => {
  const issue: IssueContextDto = {
    repository: new RepositorySlug("mamepon-developers/ai-loop-workflows"),
    issueNumber: new IssueNumber(155),
    title: "constants and DTOs",
    body: "",
    labels: [new LabelName("AI"), new LabelName("status:ready")],
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
  const pr: PullRequestContextDto = {
    repository: issue.repository,
    pullRequestNumber: new PullRequestNumber(168),
    linkedIssueNumber: issue.issueNumber,
    headBranch: new BranchName("feature/issue-155"),
    baseBranch: new BranchName("feature/base-issue-152"),
    title: "feat",
    body: "",
  };
  const hierarchy: ParentProjectHierarchyDto = {
    parent: { ...issue, issueNumber: new IssueNumber(152), status: KanbanStatus.Project },
    subIssues: [issue],
    integrationBranch: pr.baseBranch,
  };
  const verdict: ReviewGateVerdictDto = {
    eligible: true, nextStatus: KanbanStatus.InReview, impact: RiskImpact.Low, severity: RiskSeverity.Low,
    specAligned: true, hardPassed: true, verdictHeader: "ok", nextStepGuide: "",
  };
  assert.ok(issue.repository.isValid() && issue.labels.every((l) => l.isValid()));
  assert.ok(pr.headBranch.isValid() && pr.baseBranch.isValid());
  assert.equal(pr.linkedIssueNumber?.getValue(), 155);
  assert.equal(hierarchy.parent.status?.equals(KanbanStatus.Project), true);
  assert.equal(verdict.nextStatus.getValue(), "inreview");
});

test("AiLoopConfigDto can wrap the repository config with VO-typed fields", () => {
  const raw = JSON.parse(readFileSync(join(ROOT, ".github", "ai-loop.config.json"), "utf8"));
  const config: AiLoopConfigDto = { ...raw, aiLabel: new LabelName(raw.aiLabel) };
  assert.equal(config.aiLabel.isValid(), true);
  assert.equal(config.guardrails.maxChangedFiles, coreConstants.DEFAULT_MAX_CHANGED_FILES);
  assert.deepEqual(config.guardrails.protectedGlobs, coreConstants.DEFAULT_PROTECTED_GLOBS);
});
