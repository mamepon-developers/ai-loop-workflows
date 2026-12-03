#!/usr/bin/env node
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import { createGitHubClient } from "../core/github-client.ts";
import {
  ensureClaudeCliInstalled,
  runQualityGates,
  setupPackageManagerAndDeps,
  sh,
  shCapture,
} from "../core/shell-runner.ts";
import {
  renderMarkdownTemplate,
  renderPrompt,
} from "../core/template-engine.ts";
import { evaluateDiffGuardrails } from "../policies/diff-guardrail-policy.ts";
import {
  evaluateReviewGateVerdict,
  extractLinkedIssueNumber,
} from "../policies/risk-policy.ts";
import type { AiJudgeOutput, GitHubPullRequest } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const prNumber = Number(process.env.STAGE_PR_NUMBER);
const projectNumber = process.env.STAGE_PROJECT_NUMBER || "";
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const token = process.env.PROJECT_PAT ?? "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

setupPackageManagerAndDeps(config);
runQualityGates(config);

const prData = await gh.rest<GitHubPullRequest>(
  `/repos/${repo}/pulls/${prNumber}`,
);
const baseRef = prData.base.ref;
sh(`git fetch origin "${baseRef}"`);

const numstatOutput = shCapture(`git diff --numstat "origin/${baseRef}...HEAD"`);
const rawDiffOutput = shCapture(`git diff "origin/${baseRef}...HEAD"`);
const guardrailResult = evaluateDiffGuardrails({
  numstatOutput,
  rawDiffOutput,
  config,
});

const linkedIssueNumber = extractLinkedIssueNumber(prData.body);
let linkedIssueTitle = "(関連Issueなし)";
let linkedIssueBody = "";
if (linkedIssueNumber) {
  const linkedIssue = await gh.getIssue(repo, linkedIssueNumber);
  linkedIssueTitle = linkedIssue.title || "(関連Issueなし)";
  linkedIssueBody = linkedIssue.body || "";
}

ensureClaudeCliInstalled();

const judgePrompt = renderPrompt("review-judge.md", {
  ISSUE_TITLE: linkedIssueTitle,
  ISSUE_BODY: linkedIssueBody,
  GUARDRAIL_REPORT_JSON: JSON.stringify(guardrailResult, null, 2),
  PR_DIFF: rawDiffOutput.slice(0, 35000),
});

const aiJudgeResult = runClaudeJson<AiJudgeOutput>({
  prompt: judgePrompt,
  allowedTools: "Read,Grep",
  maxTurns: 8,
});

const verdict = evaluateReviewGateVerdict({ guardrailResult, aiJudgeResult });

await gh.setGateLabelOnPr(repo, prNumber, verdict.eligible);

const violationsSection =
  guardrailResult.violations.length > 0
    ? `\n**検出されたガードレール違反**:\n${guardrailResult.violations.map((v) => `- ${v}`).join("\n")}\n`
    : "";

const gateComment = renderMarkdownTemplate("review-gate-comment.md", {
  VERDICT_HEADER: verdict.verdictHeader,
  CHANGED_FILES_COUNT: guardrailResult.changedFilesCount,
  TOTAL_LINES_CHANGED: guardrailResult.totalLinesChanged,
  HARD_GUARDRAIL_PASSED: guardrailResult.passed,
  AI_IMPACT: verdict.impact,
  AI_SEVERITY: verdict.severity,
  SPEC_ALIGNED: verdict.specAligned,
  AI_REASON: aiJudgeResult.reason || "",
  VIOLATIONS_SECTION: violationsSection,
  NEXT_STEP_GUIDE: verdict.nextStepGuide,
});

await gh.commentIssue(repo, prNumber, gateComment);

if (linkedIssueNumber) {
  await gh.syncIssueKanban({
    repo,
    issueNumber: linkedIssueNumber,
    projectOwner: config.projectOwner,
    projectNumber,
    status: "Review",
    impact: verdict.impact,
    severity: verdict.severity,
  });
}
