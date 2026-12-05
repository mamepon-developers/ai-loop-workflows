#!/usr/bin/env node
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_JUDGE,
  DEFAULT_CONFIG_PATH,
  MAX_PROMPT_DIFF_CHARS,
} from "../core/constants.ts";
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
  formatHumanIssueComments,
  hasAiLabel,
} from "../policies/risk-policy.ts";
import type { AiJudgeOutput, GitHubPullRequest } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const prNumber = Number(process.env.STAGE_PR_NUMBER);
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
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
let linkedIssueHumanComments = "(補足コメントなし)";
if (linkedIssueNumber) {
  const [linkedIssue, issueComments] = await Promise.all([
    gh.getIssue(repo, linkedIssueNumber),
    gh.listIssueComments(repo, linkedIssueNumber),
  ]);
  linkedIssueTitle = linkedIssue.title || "(関連Issueなし)";
  linkedIssueBody = linkedIssue.body || "";
  linkedIssueLabels = extractLabelNames(linkedIssue.labels);
  linkedIssueHumanComments = formatHumanIssueComments(issueComments);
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

try {
  setupPackageManagerAndDeps(config);
  runQualityGates(config);
} catch (ciErr) {
  console.error(
    "[evaluate-gate] CI quality check failed; escalating to Wait:",
    ciErr,
  );
  await gh.setGateLabelOnPr(repo, prNumber, false);
  if (linkedIssueNumber) {
    await gh.syncIssueKanban({
      repo,
      issueNumber: linkedIssueNumber,
      board: config.board,
      statusKey: "wait",
    });
    await gh.commentIssue(
      repo,
      linkedIssueNumber,
      `❌ **関門②（PR #${prNumber} CI 品質検証）に失敗したため \`Wait\` へ移動しました**: 人間の確認・判断をお願いします。`,
    );
  }
  process.exit(1);
}

const baseRef = prData.base.ref;
sh(`git fetch origin "${baseRef}"`);

const numstatOutput = shCapture(`git diff --numstat "origin/${baseRef}...HEAD"`);
const rawDiffOutput = shCapture(`git diff "origin/${baseRef}...HEAD"`);

if (config.guardrails.gate2.enabled === false) {
  console.log(
    `[evaluate-gate] guardrails.gate2.enabled is false; marking PR #${prNumber} as auto-release:eligible after CI checks.`,
  );
  await gh.setGateLabelOnPr(repo, prNumber, true);
  if (linkedIssueNumber) {
    await gh.commentIssue(
      repo,
      linkedIssueNumber,
      `✅ **AI Review Gate: Auto-Release Eligible（関門② 差分・リスク監査スキップ設定）**\n\nCI 品質検証を通過し、\`.github/ai-loop.config.json\` の \`guardrails.gate2.enabled: false\` 設定に基づき PR #${prNumber} に \`auto-release:eligible\` を付与しました。`,
    );
    await gh.syncIssueKanban({
      repo,
      issueNumber: linkedIssueNumber,
      board: config.board,
      statusKey: "inreview",
    });
  }
  process.exit(0);
}

const guardrailResult = evaluateDiffGuardrails({
  numstatOutput,
  rawDiffOutput,
  config,
});

ensureClaudeCliInstalled();

const judgePrompt = renderPrompt("review-judge.md", {
  ISSUE_TITLE: linkedIssueTitle,
  ISSUE_BODY: linkedIssueBody,
  HUMAN_COMMENTS: linkedIssueHumanComments,
  GUARDRAIL_REPORT_JSON: JSON.stringify(guardrailResult, null, 2),
  PR_DIFF: rawDiffOutput.slice(0, MAX_PROMPT_DIFF_CHARS),
  OUTPUT_LANGUAGE: config.language,
});

const aiJudgeResult = await runClaudeJson<AiJudgeOutput>({
  prompt: judgePrompt,
  allowedTools: CLAUDE_TOOLS_JUDGE,
  maxTurns: CLAUDE_MAX_TURNS.REVIEW_JUDGE,
  oidcConfig: config.anthropic.oidc,
});

const verdict = evaluateReviewGateVerdict({
  guardrailResult,
  aiJudgeResult,
  riskMatrix: config.guardrails.riskMatrix,
  gate2: config.guardrails.gate2,
});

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

// Record Gate 2 audit report on the Issue (do NOT post a Gate 2 comment on the PR)
if (linkedIssueNumber) {
  await gh.commentIssue(repo, linkedIssueNumber, issueGateComment);

  // Keep in InReview when eligible; escalate to Wait if any risk/guardrail issue requires human decision
  await gh.syncIssueKanban({
    repo,
    issueNumber: linkedIssueNumber,
    board: config.board,
    statusKey: verdict.nextIssueStatusKey,
    impact: verdict.impact,
    severity: verdict.severity,
  });
}
