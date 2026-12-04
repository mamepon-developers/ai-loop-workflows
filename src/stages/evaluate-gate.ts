#!/usr/bin/env node
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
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
  hasAiLabel,
} from "../policies/risk-policy.ts";
import type { AiJudgeOutput, GitHubPullRequest } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const prNumber = Number(process.env.STAGE_PR_NUMBER);
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const prData = await gh.rest<GitHubPullRequest>(
  `/repos/${repo}/pulls/${prNumber}`,
);
const prLabelNames = extractLabelNames(prData.labels || []);
const linkedIssueNumber = extractLinkedIssueNumber(prData.body);

let linkedIssueTitle = "(関連Issueなし)";
let linkedIssueBody = "";
let linkedIssueLabels: string[] = [];
if (linkedIssueNumber) {
  const linkedIssue = await gh.getIssue(repo, linkedIssueNumber);
  linkedIssueTitle = linkedIssue.title || "(関連Issueなし)";
  linkedIssueBody = linkedIssue.body || "";
  linkedIssueLabels = extractLabelNames(linkedIssue.labels);
}

if (
  !hasAiLabel(prLabelNames, config.aiLabel) &&
  !hasAiLabel(linkedIssueLabels, config.aiLabel)
) {
  console.log(
    `[evaluate-gate] Neither PR #${prNumber} nor linked Issue carries "${config.aiLabel}" label. Skipping AI review gate.`,
  );
  process.exit(0);
}

const serverUrl = process.env.GITHUB_SERVER_URL || "https://github.com";

try {
  setupPackageManagerAndDeps(config);
  runQualityGates(config);
} catch (ciErr) {
  console.error("[evaluate-gate] CI quality check failed; escalating to Wait:", ciErr);
  await gh.setGateLabelOnPr(repo, prNumber, false);
  if (linkedIssueNumber) {
    await gh.syncIssueKanban({
      repo,
      issueNumber: linkedIssueNumber,
      board: config.board,
      statusKey: "wait",
    });
    const issueComment = await gh.commentIssue(
      repo,
      linkedIssueNumber,
      `❌ **関門②（PR #${prNumber} CI 品質検証）に失敗したため \`Wait\` へ移動しました**: 人間の確認・判断をお願いします。`,
    );
    const issueCommentUrl =
      issueComment?.html_url ||
      `${serverUrl}/${repo}/issues/${linkedIssueNumber}`;
    await gh.commentIssue(
      repo,
      prNumber,
      `❌ **関門② CI 品質検証に失敗しました**。詳細は関連 Issue（#${linkedIssueNumber}）の記載を参照してください：\n- ${issueCommentUrl}`,
    );
  } else {
    await gh.commentIssue(
      repo,
      prNumber,
      "❌ **CI 品質検証に失敗しました**: 人間の確認・判断をお願いします。",
    );
  }
  process.exit(1);
}

const baseRef = prData.base.ref;
sh(`git fetch origin "${baseRef}"`);

const numstatOutput = shCapture(`git diff --numstat "origin/${baseRef}...HEAD"`);
const rawDiffOutput = shCapture(`git diff "origin/${baseRef}...HEAD"`);
const guardrailResult = evaluateDiffGuardrails({
  numstatOutput,
  rawDiffOutput,
  config,
});

ensureClaudeCliInstalled();

const judgePrompt = renderPrompt("review-judge.md", {
  ISSUE_TITLE: linkedIssueTitle,
  ISSUE_BODY: linkedIssueBody,
  GUARDRAIL_REPORT_JSON: JSON.stringify(guardrailResult, null, 2),
  PR_DIFF: rawDiffOutput.slice(0, 35000),
});

const aiJudgeResult = await runClaudeJson<AiJudgeOutput>({
  prompt: judgePrompt,
  allowedTools: "Read,Grep",
  maxTurns: 8,
  oidcConfig: config.anthropic.oidc,
});

const verdict = evaluateReviewGateVerdict({ guardrailResult, aiJudgeResult });

await gh.setGateLabelOnPr(repo, prNumber, verdict.eligible);

const violationsSection =
  guardrailResult.violations.length > 0
    ? `\n**検出されたガードレール違反**:\n${guardrailResult.violations.map((v) => `- ${v}`).join("\n")}\n`
    : "";

const issueGateComment = renderMarkdownTemplate(
  "github/issue/review-gate-comment.md",
  {
    VERDICT_HEADER: verdict.verdictHeader,
    PR_NUMBER: prNumber,
    CHANGED_FILES_COUNT: guardrailResult.changedFilesCount,
    TOTAL_LINES_CHANGED: guardrailResult.totalLinesChanged,
    HARD_GUARDRAIL_PASSED: guardrailResult.passed,
    AI_IMPACT: verdict.impact,
    AI_SEVERITY: verdict.severity,
    SPEC_ALIGNED: verdict.specAligned,
    AI_REASON: aiJudgeResult.reason || "",
    VIOLATIONS_SECTION: violationsSection,
    NEXT_STEP_GUIDE: verdict.nextStepGuide,
  },
);

if (linkedIssueNumber) {
  const issueComment = await gh.commentIssue(
    repo,
    linkedIssueNumber,
    issueGateComment,
  );
  const issueCommentUrl =
    issueComment?.html_url ||
    `${serverUrl}/${repo}/issues/${linkedIssueNumber}`;

  const prRefComment = renderMarkdownTemplate(
    "github/pull-request/review-gate-comment.md",
    {
      VERDICT_HEADER: verdict.verdictHeader,
      ISSUE_NUMBER: linkedIssueNumber,
      ISSUE_COMMENT_URL: issueCommentUrl,
      NEXT_STEP_GUIDE: verdict.nextStepGuide,
    },
  );
  await gh.commentIssue(repo, prNumber, prRefComment);

  // Keep in InReview when eligible; escalate to Wait if any risk/guardrail issue requires human decision
  await gh.syncIssueKanban({
    repo,
    issueNumber: linkedIssueNumber,
    board: config.board,
    statusKey: verdict.nextIssueStatusKey,
    impact: verdict.impact,
    severity: verdict.severity,
  });
} else {
  await gh.commentIssue(repo, prNumber, issueGateComment);
}
