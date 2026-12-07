#!/usr/bin/env node
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  DEFAULT_BASE_BRANCH,
  DEFAULT_CONFIG_PATH,
  GITHUB_WEB_BASE_URL,
  LABEL_HUMAN_DECISION_REQUIRED,
  PROJECT_DECOMPOSED_MARKER,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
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
  buildProjectBaseBranchName,
  evaluateProjectDecompositionEligibility,
  formatAllowedRiskCells,
  formatHumanIssueComments,
  formatProjectBranchNote,
  normalizeDecomposedChildTask,
} from "../policies/risk-policy.ts";
import { formatProjectIntegrationPrLine } from "../policies/pull-request-policy.ts";
import type { GitHubIssue, ProjectDecomposerOutput } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const issueNumber = Number(process.env.STAGE_ISSUE_NUMBER);
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

function stripLeadingSectionHeading(text: string | undefined): string {
  return String(text ?? "")
    .trim()
    .replace(/^##\s*\d+\..*\r?\n+/, "")
    .trim();
}

const [issue, issueEvents, hierarchy] = await Promise.all([
  gh.getIssue(repo, issueNumber),
  gh.listIssueEvents(repo, issueNumber),
  gh.getIssueHierarchy(repo, issueNumber),
]);
const currentLabels = extractLabelNames(issue.labels);

const eligibility = evaluateProjectDecompositionEligibility({
  issueState: issue.state,
  issueBody: issue.body,
  currentLabels,
  issueEvents,
  aiLabel: config.aiLabel,
  hasParent: hierarchy.hasParent,
  existingSubIssueCount: hierarchy.subIssues.length,
});

if (!eligibility.eligible) {
  console.log(
    `[decompose-project] Skipping Issue #${issueNumber}: ${eligibility.reason}`,
  );
  process.exit(0);
}

await gh.syncIssueKanban({
  repo,
  issueNumber,
  board: config.board,
  statusKey: "project",
});

const createdChildRefs: string[] = [];

try {
  ensureClaudeCliInstalled();

  const issueComments = await gh.listIssueComments(repo, issueNumber);
  const humanComments = formatHumanIssueComments(issueComments);

  const prompt = renderPrompt("project-decomposer.md", {
    ISSUE_TITLE: issue.title || "",
    ISSUE_BODY: (issue.body || "").trim() || "(本文なし)",
    HUMAN_COMMENTS: humanComments,
    REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
    OUTPUT_LANGUAGE: config.language,
    ALLOWED_RISK_CELLS: formatAllowedRiskCells(config.guardrails.riskMatrix),
    MAX_CHANGED_FILES:
      config.guardrails.maxChangedFiles && config.guardrails.maxChangedFiles > 0
        ? String(config.guardrails.maxChangedFiles)
        : "上限なし",
    MAX_CHANGED_LINES:
      config.guardrails.gate1.maxChangedLines &&
      config.guardrails.gate1.maxChangedLines > 0
        ? String(config.guardrails.gate1.maxChangedLines)
        : "上限なし",
    PROTECTED_GLOBS:
      config.guardrails.protectedGlobs.length > 0
        ? config.guardrails.protectedGlobs.join(", ")
        : "(なし)",
  });

  const decomposition = await runClaudeJson<ProjectDecomposerOutput>({
    prompt,
    allowedTools: CLAUDE_TOOLS_READONLY,
    maxTurns: CLAUDE_MAX_TURNS.PROJECT_DECOMPOSER,
    oidcConfig: config.anthropic.oidc,
  });

  const rawTasks = Array.isArray(decomposition.tasks)
    ? decomposition.tasks.filter((t) => Boolean(String(t?.title ?? "").trim()))
    : [];

  if (decomposition.needs_human_decision === true || rawTasks.length === 0) {
    const reason =
      decomposition.decision_reason ||
      "Project 要件に設計判断が必要な箇所があり、安全な子 Issue 分割を一意に確定できませんでした。";
    await gh.addLabels(repo, issueNumber, [LABEL_HUMAN_DECISION_REQUIRED]);
    await gh.syncIssueKanban({
      repo,
      issueNumber,
      board: config.board,
      statusKey: "wait",
    });
    await gh.commentIssue(
      repo,
      issueNumber,
      `⏸️ **Project タスク分割にあたり人間の判断が必要です（Status: \`Wait\` へ移動）**: ${reason}\n\n補足コメントまたは本文を追記のうえ、再度 \`status:project\`（および \`${config.aiLabel}\`）ラベルを付与してください。`,
    );
    process.exit(0);
  }

  const preparedTasks = rawTasks.map((rawTask, idx) => {
    const normalized = normalizeDecomposedChildTask(
      rawTask,
      config.guardrails.riskMatrix,
    );

    const parentContextBlock = `> **親 Project**: #${issueNumber}（推奨着手順: Step ${idx + 1}/${rawTasks.length}）\n\n`;
    const decisionBanner = !normalized.aiEligible
      ? `> ⚠️ **人間対応タスク（Status: \`Backlog\`）**: 保護パス変更またはリスク基準超過を伴うため \`${config.aiLabel}\` ラベルは付与していません。人間が対応または確認してください。\n\n`
      : "";

    const childBody = renderMarkdownTemplate("github/issue/spec-body.md", {
      AUTHOR_NOTES_BLOCK: parentContextBlock,
      HUMAN_DECISION_BANNER: decisionBanner,
      AI_LABEL: config.aiLabel,
      IMPACT: normalized.impact,
      SEVERITY: normalized.severity,
      OVERVIEW_SECTION:
        stripLeadingSectionHeading(rawTask.overview) || normalized.title,
      INVESTIGATION_SECTION:
        stripLeadingSectionHeading(rawTask.investigation) || "（調査結果なし）",
      ACCEPTANCE_CRITERIA_SECTION:
        stripLeadingSectionHeading(rawTask.acceptance_criteria) ||
        `- [ ] \`${config.commands.lint}\` / \`${config.commands.typecheck}\` / \`${config.commands.build}\` / \`${config.commands.test}\` がすべてエラーなしで通る。`,
      TEST_PLAN_SECTION:
        stripLeadingSectionHeading(rawTask.test_plan) ||
        `- \`${config.commands.test}\` を実行し、全テストケースが pass することを確認します。`,
      RISK_RATIONALE_SECTION:
        stripLeadingSectionHeading(rawTask.risk_rationale) ||
        `- Impact: ${normalized.impact} / Severity: ${normalized.severity}`,
    });

    return { idx, normalized, childBody };
  });

  // Step 0: Idempotently create the Project integration branch from the default branch.
  // An existing branch (HTTP 422 "already exists") is tolerated by createBranchFromBase;
  // any other failure propagates to the catch block below (parent → Wait).
  // Operational notes:
  // - On a re-run (created === false) the existing branch keeps its current SHA; it does NOT
  //   fast-forward to commits that landed on the default branch in the meantime.
  // - If Step 1 fails after this step succeeds, the parent moves to Wait with only the
  //   integration branch created; a re-run reuses it thanks to the 422 tolerance above.
  const projectBaseBranch = buildProjectBaseBranchName(
    issueNumber,
    config.branches.projectBase,
  );
  let defaultBaseBranch: string = DEFAULT_BASE_BRANCH;
  try {
    defaultBaseBranch = await gh.getDefaultBranch(repo);
  } catch (defaultBranchErr) {
    console.warn(
      `[decompose-project] Failed to resolve default branch; falling back to "${DEFAULT_BASE_BRANCH}":`,
      defaultBranchErr,
    );
  }
  const { created: projectBranchCreated } = await gh.createBranchFromBase(
    repo,
    { branch: projectBaseBranch, baseBranch: defaultBaseBranch },
  );
  console.log(
    `[decompose-project] Project integration branch "${projectBaseBranch}" ${projectBranchCreated ? "created" : "already exists"} (base: "${defaultBaseBranch}").`,
  );
  const projectBranchNote = formatProjectBranchNote({
    projectBranch: projectBaseBranch,
    baseBranch: defaultBaseBranch,
  });

  // Step 1: Create all child Issues with title only and empty body, and link each as a Sub-issue first
  const createdChildren: Array<{
    issue: GitHubIssue;
    prepared: (typeof preparedTasks)[number];
  }> = [];

  for (const prepared of preparedTasks) {
    const createdChild = await gh.createIssue(repo, {
      title: prepared.normalized.title,
      body: "",
    });
    createdChildRefs.push(`#${createdChild.number}`);

    await gh.addSubIssue(repo, {
      parentIssueNumber: issueNumber,
      parentNodeId: issue.node_id,
      childIssueNumber: createdChild.number,
      childNodeId: createdChild.node_id,
      childDatabaseId: createdChild.id,
    });

    createdChildren.push({ issue: createdChild, prepared });
  }

  // Step 2: Populate specification body, labels, and Kanban board fields on each created child Issue
  const createdSummaryLines: string[] = [];

  for (const { issue: createdChild, prepared } of createdChildren) {
    const { idx, normalized, childBody } = prepared;

    await gh.updateIssue(repo, createdChild.number, { body: childBody });

    if (normalized.aiEligible) {
      await gh.addLabels(repo, createdChild.number, [config.aiLabel]);
    }

    await gh.syncIssueKanban({
      repo,
      issueNumber: createdChild.number,
      board: config.board,
      statusKey: normalized.initialStatusKey,
      impact: normalized.impact,
      severity: normalized.severity,
    });

    const ownerBadge = normalized.aiEligible
      ? `🤖 \`${config.aiLabel}\` (\`${normalized.impact} × ${normalized.severity}\`, Status: \`Backlog\`)`
      : `👤 人間対応 (\`${normalized.impact} × ${normalized.severity}\`, Status: \`Backlog\`)`;
    createdSummaryLines.push(
      `${idx + 1}. #${createdChild.number} ${normalized.title} — ${ownerBadge}`,
    );
  }

  const latestParent = await gh.getIssue(repo, issueNumber);
  const existingParentBody = (latestParent.body ?? "").trim();
  const decomposedSection = [
    PROJECT_DECOMPOSED_MARKER,
    "## 分割された子 Issue（Sub-issues）",
    `${projectBranchNote}\n`,
    // Placeholder replaced with the PR number/URL once the integration PR is opened.
    `${formatProjectIntegrationPrLine()}\n`,
    decomposition.decomposition_summary
      ? `${decomposition.decomposition_summary.trim()}\n`
      : "",
    ...createdSummaryLines,
  ]
    .filter(Boolean)
    .join("\n");

  const updatedParentBody = existingParentBody
    ? `${existingParentBody}\n\n---\n\n${decomposedSection}\n`
    : `${decomposedSection}\n`;
  await gh.updateIssue(repo, issueNumber, { body: updatedParentBody });

  // TODO(#75): Once the integration PR flow (ai/project-<N> → default branch) lands, update the
  // trailing "自動で `Done` へ移動します" sentence to describe the integration-PR-then-Done flow.
  await gh.commentIssue(
    repo,
    issueNumber,
    `🗂️ **Project タスク分割完了（子 Issue ${createdSummaryLines.length} 件を作成）**:\n\n${projectBranchNote}\n\n${decomposition.decomposition_summary ? `${decomposition.decomposition_summary.trim()}\n\n` : ""}${createdSummaryLines.join("\n")}\n\n各子 Issue はガードレール適合粒度で \`Backlog\` に配置されています。推奨順序に沿って \`status:ready\` を付与すると AI が自動実装し \`InReview\` まで進行します。すべての子 Issue が \`Release\` になると本 Project Issue は自動で \`Done\` へ移動します。`,
  );

  console.log(
    `[decompose-project] Decomposed Project Issue #${issueNumber} into ${createdSummaryLines.length} sub-issues.`,
  );
} catch (err) {
  console.error("[decompose-project] Failed to decompose Project issue:", err);
  const runUrl = `${process.env.GITHUB_SERVER_URL || GITHUB_WEB_BASE_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
  const partialNote =
    createdChildRefs.length > 0
      ? `\n\n> ℹ️ エラー発生前に作成済みの子 Issue: ${createdChildRefs.join(", ")}`
      : "";
  await gh
    .commentIssue(
      repo,
      issueNumber,
      `⚠️ **Project タスク分割中にエラーが発生したため \`Wait\` に移動しました**: 人間の確認をお願いします（実行ログ: ${runUrl}）。${partialNote}`,
    )
    .catch((commentErr) => {
      console.warn(
        "[decompose-project] Failed to post error comment on parent issue:",
        commentErr,
      );
    });
  await gh
    .syncIssueKanban({
      repo,
      issueNumber,
      board: config.board,
      statusKey: "wait",
    })
    .catch((syncErr) => {
      console.warn(
        "[decompose-project] Failed to move parent issue to Wait on error:",
        syncErr,
      );
    });
  process.exit(1);
}
