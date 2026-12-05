#!/usr/bin/env node
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  DEFAULT_CONFIG_PATH,
} from "../core/constants.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import { ensureClaudeCliInstalled } from "../core/shell-runner.ts";
import {
  renderMarkdownTemplate,
  renderPrompt,
} from "../core/template-engine.ts";
import {
  buildBlankIssueWaitComment,
  evaluateSpecInitialStatus,
  evaluateSpecWriterEligibility,
  formatAllowedRiskCells,
  formatHumanIssueComments,
  normalizeRiskLevel,
  shouldDeferBlankIssueSpecOnWait,
} from "../policies/risk-policy.ts";
import type { SpecWriterOutput } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const issueNumber = Number(process.env.STAGE_ISSUE_NUMBER);
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;

const gh = createGitHubClient(
  process.env.GH_TOKEN || process.env.PROJECT_PAT,
);
const config = loadRepoConfig(configPath);

const [issue, hierarchy] = await Promise.all([
  gh.getIssue(repo, issueNumber),
  gh.getIssueHierarchy(repo, issueNumber),
]);
const currentLabels = extractLabelNames(issue.labels);

function stripLeadingSectionHeading(text: string | undefined): string {
  return String(text ?? "")
    .trim()
    .replace(/^##\s*\d+\..*\r?\n+/, "")
    .trim();
}

const eligibility = evaluateSpecWriterEligibility({
  issueBody: issue.body,
  currentLabels,
  hasParent: hierarchy.hasParent || Boolean(issue.parent_issue_url),
  subIssueCount:
    hierarchy.subIssues.length || (issue.sub_issues_summary?.total ?? 0),
});

if (!eligibility.eligible) {
  if (eligibility.syncProjectBoard) {
    await gh.syncIssueKanban({
      repo,
      issueNumber,
      board: config.board,
      statusKey: "project",
    });
  } else if (eligibility.syncBacklogIfUnlabeled) {
    await gh.syncIssueKanban({
      repo,
      issueNumber,
      board: config.board,
      statusKey: "backlog",
    });
  }
  console.log(`[write-spec] Issue #${issueNumber}: ${eligibility.reason}`);
  process.exit(0);
}

await gh.syncIssueKanban({
  repo,
  issueNumber,
  board: config.board,
  statusKey: "backlog",
});

try {
  ensureClaudeCliInstalled();

  const issueComments = await gh.listIssueComments(repo, issueNumber);
  const humanComments = formatHumanIssueComments(issueComments);

  const prompt = renderPrompt("spec-writer.md", {
    ISSUE_TITLE: issue.title || "",
    ISSUE_NOTES: (issue.body || "").trim() || "(なし)",
    HUMAN_COMMENTS: humanComments,
    REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
    OUTPUT_LANGUAGE: config.language,
    ALLOWED_RISK_CELLS: formatAllowedRiskCells(config.guardrails.riskMatrix),
    MAX_CHANGED_FILES:
      config.guardrails.maxChangedFiles && config.guardrails.maxChangedFiles > 0
        ? String(config.guardrails.maxChangedFiles)
        : "上限なし",
    MAX_CHANGED_LINES:
      config.guardrails.maxChangedLines && config.guardrails.maxChangedLines > 0
        ? String(config.guardrails.maxChangedLines)
        : "上限なし",
  });

  const specResult = await runClaudeJson<SpecWriterOutput>({
    prompt,
    allowedTools: CLAUDE_TOOLS_READONLY,
    maxTurns: CLAUDE_MAX_TURNS.SPEC_WRITER,
    oidcConfig: config.anthropic.oidc,
  });

  const impact = normalizeRiskLevel(specResult.impact, "Medium");
  const severity = normalizeRiskLevel(specResult.severity, "Medium");
  const targetStatusKey = evaluateSpecInitialStatus(specResult);
  const origNotes = (issue.body || "").trim();

  const decisionBanner =
    targetStatusKey === "wait"
      ? `> ⚠️ **人間の判断が必要です（Status: \`Wait\`）**: ${specResult.decision_reason || `仕様確定にあたり設計判断が必要です。内容を編集後、AIに実装させる場合は \`${config.aiLabel}\` と \`status:ready\` ラベルを付与してください。`}\n\n`
      : "";

  const updatedBody = renderMarkdownTemplate("github/issue/spec-body.md", {
    AUTHOR_NOTES_BLOCK: origNotes ? `> **作成者初期メモ**: ${origNotes}\n\n` : "",
    HUMAN_DECISION_BANNER: decisionBanner,
    AI_LABEL: config.aiLabel,
    IMPACT: impact,
    SEVERITY: severity,
    OVERVIEW_SECTION:
      stripLeadingSectionHeading(specResult.overview) ||
      stripLeadingSectionHeading(specResult.spec_markdown),
    INVESTIGATION_SECTION:
      stripLeadingSectionHeading(specResult.investigation) || "（調査結果なし）",
    ACCEPTANCE_CRITERIA_SECTION:
      stripLeadingSectionHeading(specResult.acceptance_criteria) ||
      `- [ ] \`${config.commands.lint}\` / \`${config.commands.typecheck}\` / \`${config.commands.build}\` / \`${config.commands.test}\` がすべてエラーなしで通る。`,
    TEST_PLAN_SECTION:
      stripLeadingSectionHeading(specResult.test_plan) ||
      `- \`${config.commands.test}\` を実行し、全テストケースが pass することを確認します。`,
    RISK_RATIONALE_SECTION:
      stripLeadingSectionHeading(specResult.risk_rationale) ||
      `- Impact: ${impact} / Severity: ${severity}`,
  });

  // Re-verify right before writing in case the issue was linked as a sub-issue or populated while Claude ran
  const [latestIssue, latestHierarchy] = await Promise.all([
    gh.getIssue(repo, issueNumber),
    gh.getIssueHierarchy(repo, issueNumber),
  ]);
  const latestEligibility = evaluateSpecWriterEligibility({
    issueBody: latestIssue.body,
    currentLabels: extractLabelNames(latestIssue.labels),
    hasParent:
      latestHierarchy.hasParent || Boolean(latestIssue.parent_issue_url),
    subIssueCount:
      latestHierarchy.subIssues.length ||
      (latestIssue.sub_issues_summary?.total ?? 0),
  });
  if (!latestEligibility.eligible) {
    console.log(
      `[write-spec] Skipping write for Issue #${issueNumber}: ${latestEligibility.reason}`,
    );
    process.exit(0);
  }

  if (
    shouldDeferBlankIssueSpecOnWait({
      targetStatusKey,
      issueBody: latestIssue.body,
    })
  ) {
    // Title-only blank Issue escalated to Wait: keep the body untouched and leave a caution comment instead
    await gh.commentIssue(
      repo,
      issueNumber,
      buildBlankIssueWaitComment({
        decisionReason: specResult.decision_reason,
        aiLabel: config.aiLabel,
        impact,
        severity,
      }),
    );
    await gh.syncIssueKanban({
      repo,
      issueNumber,
      board: config.board,
      statusKey: "wait",
      impact,
      severity,
    });
    console.log(
      `[write-spec] Issue #${issueNumber} is blank and needs human decision; kept body and commented (Status=wait, Impact=${impact}, Severity=${severity}).`,
    );
  } else {
    await gh.updateIssue(repo, issueNumber, { body: updatedBody });

    await gh.syncIssueKanban({
      repo,
      issueNumber,
      board: config.board,
      statusKey: targetStatusKey,
      impact,
      severity,
    });

    console.log(
      `[write-spec] Updated Issue #${issueNumber} spec (Status=${targetStatusKey}, Impact=${impact}, Severity=${severity}).`,
    );
  }
} catch (err) {
  console.error("[write-spec] Failed to generate specification:", err);
  await gh.commentIssue(
    repo,
    issueNumber,
    "⚠️ **事前調査中にエラーが発生しました**: 人間の確認・判断が必要なため Status を **`Wait`** に移動しました。",
  );
  await gh.syncIssueKanban({
    repo,
    issueNumber,
    board: config.board,
    statusKey: "wait",
  });
  process.exit(1);
}
