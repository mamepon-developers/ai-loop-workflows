import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as coreConstants from "../core/entities/constants/index.ts";
import * as srcConstants from "../src/core/constants.ts";
import { BranchName, IssueNumber, KanbanStatus, LabelName, PullRequestNumber, RepositorySlug, RiskImpact, RiskSeverity } from "../core/entities/vo/index.ts";
import type { AiLoopConfigDto, IssueContextDto, ParentProjectHierarchyDto, PullRequestContextDto, ReviewGateVerdictDto } from "../core/entities/dto/index.ts";

const ROOT = join(import.meta.dirname, "..");
// NOTE: the `../src/core/constants.ts` import above is only for parity checks; drop it when legacy `src/core` is removed (Step 13).
test("core/entities/constants and core/entities/dto do not depend on src/", () => {
  for (const dir of ["constants", "dto"].map((d) => join(ROOT, "core", "entities", d))) {
    for (const file of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir, file), "utf8"), /from\s+["'][^"']*\/src\//, file);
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
    repository: new RepositorySlug("mamepon-developers/ai-loop-workflows"), issueNumber: new IssueNumber(155), state: "open",
    title: "constants and DTOs", body: "", labels: [new LabelName("AI"), new LabelName("status:ready")],
    status: KanbanStatus.Ready, impact: RiskImpact.Low, severity: RiskSeverity.Low,
  };
  const pr: PullRequestContextDto = {
    repository: issue.repository, pullRequestNumber: new PullRequestNumber(168), linkedIssueNumber: issue.issueNumber,
    headBranch: new BranchName("feature/issue-155"), baseBranch: new BranchName("feature/base-issue-152"), title: "feat", body: "",
    labels: [new LabelName("AI"), new LabelName(coreConstants.LABEL_AUTO_RELEASE_ELIGIBLE)],
  };
  const hierarchy: ParentProjectHierarchyDto = {
    parent: { ...issue, issueNumber: new IssueNumber(152), status: KanbanStatus.Project }, subIssues: [issue], integrationBranch: pr.baseBranch,
  };
  const verdict: ReviewGateVerdictDto = {
    eligible: true, nextStatus: KanbanStatus.InReview, impact: RiskImpact.Low, severity: RiskSeverity.Low,
    specAligned: true, hardPassed: true, verdictHeader: "ok", nextStepGuide: "",
  };
  assert.ok(issue.repository.isValid() && issue.labels.every((l) => l.isValid()));
  assert.ok(pr.headBranch.isValid() && pr.baseBranch.isValid());
  assert.equal(pr.linkedIssueNumber?.getValue(), 155);
  assert.equal(issue.state, "open");
  assert.ok(pr.labels.some((l) => l.getValue() === "auto-release:eligible"));
  assert.equal(hierarchy.parent.status?.equals(KanbanStatus.Project), true);
  assert.equal(verdict.nextStatus.getValue(), "inreview");
});

test("AiLoopConfigDto can wrap the caller-repo starter config with VO-typed fields", () => {
  const raw = JSON.parse(readFileSync(join(ROOT, "templates", "caller-repo", ".github", "ai-loop.config.json"), "utf8"));
  const config: AiLoopConfigDto = { ...raw, aiLabel: new LabelName(raw.aiLabel) };
  assert.equal(config.aiLabel.isValid(), true);
  assert.equal(config.branches.issue, coreConstants.DEFAULT_ISSUE_BRANCH_PATTERN);
  assert.equal(config.pullRequest.issue.titleTemplate, coreConstants.DEFAULT_ISSUE_PR_TITLE_TEMPLATE);
});
