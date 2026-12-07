#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { runClaudeAgent, runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_JUDGE,
  DEFAULT_BASE_BRANCH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
  DEFAULT_TEMP_DIR,
  GITHUB_WEB_BASE_URL,
  LABEL_HUMAN_DECISION_REQUIRED,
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
  applyVerifiedChecklistIndices,
  extractUncheckedChecklistItems,
  renderMarkdownTemplateWithOverride,
  renderPrompt,
  upsertPullRequestSection,
} from "../core/template-engine.ts";
import {
  ensureLinkedIssueReference,
  renderPullRequestTitle,
} from "../policies/pull-request-policy.ts";
import {
  buildIssueBranchName,
  buildProjectBaseBranchName,
  evaluateImplementationEligibility,
  formatAllowedRiskCells,
  formatHumanIssueComments,
  formatPullRequestBaseBranchNote,
  resolveImplementationBaseBranch,
} from "../policies/risk-policy.ts";
import type {
  AcceptanceCheckOutput,
  ImplementationBaseBranchDecision,
} from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const issueNumber = Number(process.env.STAGE_ISSUE_NUMBER);
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const issue = await gh.getIssue(repo, issueNumber);
const labelNames = extractLabelNames(issue.labels);
const eligibility = evaluateImplementationEligibility(
  labelNames,
  config.aiLabel,
  {
    riskMatrix: config.guardrails.riskMatrix,
    gate1: config.guardrails.gate1,
  },
);

// Skip cleanly without modifying status when the Issue does not carry the `AI` tag
if (!eligibility.eligible && eligibility.skipWithoutEscalation) {
  console.log(`[implement] Skipping Issue #${issueNumber}: ${eligibility.reason}`);
  process.exit(0);
}

// Gate 1: AI-tagged tasks with unresolved human decisions or outside the configured risk matrix -> escalate to Wait
if (!eligibility.eligible) {
  console.log(`[implement] Escalating to Wait: ${eligibility.reason}`);
  await gh.syncIssueKanban({
    repo,
    issueNumber,
    board: config.board,
    statusKey: eligibility.nextStatusOnReject ?? "wait",
  });
  const allowedCells = formatAllowedRiskCells(config.guardrails.riskMatrix);
  const guidance = labelNames.includes(LABEL_HUMAN_DECISION_REQUIRED)
    ? `未解決の人間判断（\`${LABEL_HUMAN_DECISION_REQUIRED}\` ラベル）が残っています（現在のラベル: \`${labelNames.join(", ")}\`）。Issue 本文・コメントで判断内容を確定し、\`${LABEL_HUMAN_DECISION_REQUIRED}\` ラベルを外した上で再度 \`status:ready\` を付与してください。`
    : `\`${config.aiLabel}\` タグ付きタスクで AI が自動実装を行う設定は ${allowedCells} です（現在のラベル: \`${labelNames.join(", ")}\`）。人間が直接実装するか、タスク分割または \`.github/ai-loop.config.json\` の \`guardrails.riskMatrix\` 設定を見直した上で再度 \`status:ready\` を付与してください。`;
  await gh.commentIssue(
    repo,
    issueNumber,
    `⏸️ **人間の対応・判断が必要です（Status: \`Wait\` へ移動）**: ${guidance}\n\n- 判定理由: ${eligibility.reason}`,
  );
  process.exit(0);
}

/**
 * Resolves the implementation base branch via `resolveImplementationBaseBranch`.
 * Any failure while fetching the hierarchy or checking the integration branch is logged
 * and falls back to the default branch so implementation is never blocked.
 */
async function resolveBaseBranchForIssue(defaultBranch: string): Promise<{
  decision: ImplementationBaseBranchDecision;
  parentIssueNumber: number | null;
}> {
  let parentIssueNumber: number | null = null;
  let parentLabels: string[] = [];
  let projectBranchExists = false;
  try {
    const hierarchy = await gh.getIssueHierarchy(repo, issueNumber);
    if (hierarchy.hasParent && hierarchy.parent) {
      parentIssueNumber = hierarchy.parent.number;
      parentLabels = hierarchy.parent.labels;
      projectBranchExists = await gh.branchExists(
        repo,
        buildProjectBaseBranchName(
          parentIssueNumber,
          config.branches.projectBase,
        ),
      );
    }
  } catch (err) {
    console.warn(
      `[implement] Failed to resolve parent Project integration branch; falling back to default branch "${defaultBranch}":`,
      err,
    );
    return {
      decision: resolveImplementationBaseBranch({
        defaultBranch,
        projectBranchPattern: config.branches.projectBase,
      }),
      parentIssueNumber: null,
    };
  }
  return {
    decision: resolveImplementationBaseBranch({
      defaultBranch,
      parentIssueNumber,
      parentLabels,
      projectBranchExists,
      projectBranchPattern: config.branches.projectBase,
    }),
    parentIssueNumber,
  };
}

// Transition Ready -> InProgress automatically
await gh.syncIssueKanban({
  repo,
  issueNumber,
  board: config.board,
  statusKey: "inprogress",
});

try {
  setupPackageManagerAndDeps(config);
  ensureClaudeCliInstalled();

  const defaultBranch =
    shCapture("git remote show origin | sed -n '/HEAD branch/s/.*: //p'") ||
    DEFAULT_BASE_BRANCH;
  const { decision: baseDecision, parentIssueNumber } =
    await resolveBaseBranchForIssue(defaultBranch);
  const baseBranch = baseDecision.baseBranch;
  console.log(`[implement] Base branch: "${baseBranch}" (${baseDecision.reason})`);
  const branchName = buildIssueBranchName({
    issueNumber,
    hasParentProject: baseDecision.isProjectBranch,
    branches: config.branches,
  });
  console.log(`[implement] Working branch: "${branchName}"`);
  sh(`git fetch origin "${baseBranch}"`);
  sh(`git checkout -B "${branchName}" "origin/${baseBranch}"`);

  // Snapshot any pre-existing linter auto-format diffs on the base branch so
  // global `--write` linters do not pollute the PR with unrelated files.
  const preExistingLintDiffs = new Map<string, string>();
  if (config.commands.lint) {
    try {
      sh(config.commands.lint);
      const dirtyFiles = shCapture("git diff --name-only")
        .split("\n")
        .map((f) => f.trim())
        .filter(Boolean);
      for (const filePath of dirtyFiles) {
        preExistingLintDiffs.set(
          filePath,
          shCapture(`git diff -- "${filePath}"`),
        );
      }
    } catch {
      // Ignore baseline lint failures before implementation
    } finally {
      sh("git checkout -- .");
    }
  }

  const issueComments = await gh.listIssueComments(repo, issueNumber);
  const humanComments = formatHumanIssueComments(issueComments);

  const prompt = renderPrompt("implementer.md", {
    ISSUE_NUMBER: issueNumber,
    ISSUE_TITLE: issue.title || "",
    ISSUE_BODY: issue.body || "",
    HUMAN_COMMENTS: humanComments,
    REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
    CMD_LINT: config.commands.lint,
    CMD_TYPECHECK: config.commands.typecheck,
    CMD_BUILD: config.commands.build,
    CMD_TEST: config.commands.test,
  });

  await runClaudeAgent({
    prompt,
    allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
    maxTurns: CLAUDE_MAX_TURNS.IMPLEMENTER,
    oidcConfig: config.anthropic.oidc,
  });

  runQualityGates(config);

  // Revert files whose diff matches pre-existing base-branch linter formatting byte-for-byte
  for (const [filePath, baselineDiff] of preExistingLintDiffs.entries()) {
    const currentDiff = shCapture(`git diff -- "${filePath}"`);
    if (currentDiff && currentDiff === baselineDiff) {
      sh(`git checkout -- "${filePath}"`);
    }
  }

  const statusPorcelain = shCapture("git status --porcelain");
  if (!statusPorcelain) {
    throw new Error("No code changes were produced by Claude Code.");
  }

  const commitIdentity = await gh.resolveCommitIdentity(
    process.env.GH_APP_SLUG,
  );
  sh(`git config user.name "${commitIdentity.name}"`);
  sh(`git config user.email "${commitIdentity.email}"`);
  sh("git add -A");
  const safeTitle = String(issue.title || "").replace(/"/g, "'");
  sh(`git commit -m "feat: implement #${issueNumber} (${safeTitle})"`);
  sh(`git push --force-with-lease origin "${branchName}"`);

  const existingPrNum = shCapture(
    `GH_TOKEN="${token}" gh pr list --repo "${repo}" --head "${branchName}" --json number --jq '.[0].number // empty'`,
  );

  let prNum = existingPrNum;
  if (prNum) {
    // Re-run with an already open PR: keep its base in sync with the resolved base branch.
    try {
      const existingBase = shCapture(
        `GH_TOKEN="${token}" gh pr view "${prNum}" --repo "${repo}" --json baseRefName --jq '.baseRefName'`,
      );
      if (existingBase && existingBase !== baseBranch) {
        console.log(
          `[implement] Updating base of PR #${prNum} from "${existingBase}" to "${baseBranch}".`,
        );
        sh(
          `GH_TOKEN="${token}" gh pr edit "${prNum}" --repo "${repo}" --base "${baseBranch}"`,
        );
      }
    } catch (err) {
      console.warn(
        `[implement] Failed to sync base branch of existing PR #${prNum} to "${baseBranch}":`,
        err,
      );
    }
  } else {
    const prBodyPath = `${process.env.RUNNER_TEMP || DEFAULT_TEMP_DIR}/pr-body-${issueNumber}.md`;
    writeFileSync(
      prBodyPath,
      ensureLinkedIssueReference(
        renderMarkdownTemplateWithOverride(
          "github/pull-request/body.md",
          config.pullRequest.issue.bodyTemplatePath,
          {
            ISSUE_NUMBER: issueNumber,
            ISSUE_TITLE: issue.title || "",
            BASE_BRANCH_NOTE: formatPullRequestBaseBranchNote({
              decision: baseDecision,
              parentIssueNumber,
            }),
          },
        ),
        issueNumber,
        "Refs",
      ),
      "utf8",
    );
    // Sanitized (no `"`, `` ` ``, `$`, `\`, control chars) so it is safe inside a double-quoted shell argument.
    const prTitle = renderPullRequestTitle(
      config.pullRequest.issue.titleTemplate,
      {
        ISSUE_NUMBER: issueNumber,
        ISSUE_TITLE: safeTitle,
        HEAD_BRANCH: branchName,
        BASE_BRANCH: baseBranch,
      },
      DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
    );
    // Ensure the AI label exists so it can be attached at creation time (visible on the `opened` event).
    await gh.ensureLabel(repo, config.aiLabel);
    const reviewerFlag =
      config.reviewers.length > 0
        ? `--reviewer "${config.reviewers.join(",")}"`
        : "";
    sh(
      `GH_TOKEN="${token}" gh pr create --repo "${repo}" --base "${baseBranch}" --head "${branchName}" --title "${prTitle}" --body-file "${prBodyPath}" --label "${config.aiLabel}" ${reviewerFlag}`,
    );
    prNum = shCapture(
      `GH_TOKEN="${token}" gh pr list --repo "${repo}" --head "${branchName}" --json number --jq '.[0].number // empty'`,
    );
  }

  if (prNum) {
    // Kept for idempotency when re-running against an already open PR.
    await gh.addLabels(repo, Number(prNum), [config.aiLabel]);
    const prUrl = `${process.env.GITHUB_SERVER_URL || GITHUB_WEB_BASE_URL}/${repo}/pull/${prNum}`;
    const latestIssue = await gh.getIssue(repo, issueNumber);
    let workingBody = latestIssue.body ?? "";

    // Before transitioning InProgress -> InReview, verify acceptance criteria checkboxes
    // against the implemented diff & passing quality gates and check off satisfied items.
    const uncheckedItems = extractUncheckedChecklistItems(workingBody);
    if (uncheckedItems.length > 0) {
      const implementedDiff = shCapture(
        `git diff "origin/${baseBranch}...HEAD"`,
      ).slice(0, MAX_PROMPT_DIFF_CHARS);
      const checkPrompt = renderPrompt("acceptance-checker.md", {
        ISSUE_NUMBER: issueNumber,
        ISSUE_TITLE: latestIssue.title || "",
        ISSUE_BODY: workingBody,
        HUMAN_COMMENTS: humanComments,
        CHECKLIST_ITEMS_JSON: JSON.stringify(uncheckedItems, null, 2),
        QUALITY_GATES_STATUS:
          "lint / typecheck / build / test の全品質ゲートコマンドがエラーゼロ（exit code 0）で通過済み",
        IMPLEMENTED_DIFF: implementedDiff,
      });

      const checkResult = await runClaudeJson<AcceptanceCheckOutput>({
        prompt: checkPrompt,
        allowedTools: CLAUDE_TOOLS_JUDGE,
        maxTurns: CLAUDE_MAX_TURNS.ACCEPTANCE_CHECKER,
        oidcConfig: config.anthropic.oidc,
      });

      const verifiedIndices = Array.isArray(checkResult.verified_indices)
        ? checkResult.verified_indices.filter((n) => Number.isInteger(n))
        : [];
      workingBody = applyVerifiedChecklistIndices(workingBody, verifiedIndices);

      const unmetIndices = Array.isArray(checkResult.unmet_required_indices)
        ? checkResult.unmet_required_indices.filter((n) => Number.isInteger(n))
        : [];
      if (unmetIndices.length > 0) {
        const partialBody = upsertPullRequestSection(workingBody, prUrl);
        if (partialBody !== (latestIssue.body ?? "")) {
          await gh.updateIssue(repo, issueNumber, { body: partialBody });
        }
        throw new Error(
          `Unmet required acceptance criteria indices: [${unmetIndices.join(", ")}] (${checkResult.summary || ""})`,
        );
      }
    }

    const updatedIssueBody = upsertPullRequestSection(workingBody, prUrl);
    if (updatedIssueBody !== (latestIssue.body ?? "")) {
      await gh.updateIssue(repo, issueNumber, { body: updatedIssueBody });
    }
  }

  // Transition InProgress -> InReview automatically
  await gh.syncIssueKanban({
    repo,
    issueNumber,
    board: config.board,
    statusKey: "inreview",
  });
} catch (err) {
  console.error("[implement] Autonomous implementation failed; escalating to Wait:", err);
  const runUrl = `${process.env.GITHUB_SERVER_URL || GITHUB_WEB_BASE_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
  await gh.syncIssueKanban({
    repo,
    issueNumber,
    board: config.board,
    statusKey: "wait",
  });
  await gh.commentIssue(
    repo,
    issueNumber,
    `⚠️ **自動実装または品質ゲートで問題が発生したため \`Wait\` へ移動しました**: 人間の判断・仕様確認をお願いします（実行ログ: ${runUrl}）。`,
  );
  process.exit(1);
}
