#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { runClaudeAgent } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  DEFAULT_CONFIG_PATH,
  GITHUB_WEB_BASE_URL,
  MERGEABLE_POLL_INTERVAL_MS,
  MERGEABLE_POLL_MAX_ATTEMPTS,
  POST_REBASE_PUSH_SETTLE_MS,
  PR_MERGEABLE_STATE_UNKNOWN,
} from "../core/constants.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import { resolveAnthropicAuth } from "../core/oidc-auth.ts";
import {
  ensureClaudeCliInstalled,
  runQualityGates,
  setupPackageManagerAndDeps,
  sh,
  shCapture,
} from "../core/shell-runner.ts";
import { renderPrompt } from "../core/template-engine.ts";
import { evaluateDiffGuardrails } from "../policies/diff-guardrail-policy.ts";
import {
  canAttemptAiConflictResolution,
  evaluateMergeConflictAction,
  evaluateReleasePromotion,
  extractLinkedIssueNumber,
  hasUnresolvedConflictMarkers,
  shouldExplicitlyCloseLinkedIssueAfterMerge,
} from "../policies/risk-policy.ts";
import type { GitHubPullRequest } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const prNumber = Number(process.env.STAGE_PR_NUMBER);
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const config = loadRepoConfig(configPath);
const gh = createGitHubClient(token, {
  projectIntegration: {
    branches: config.branches,
    pullRequest: config.pullRequest.projectIntegration,
    reviewers: config.reviewers,
  },
});

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPullRequestWithMergeability(): Promise<GitHubPullRequest> {
  let latest = await gh.rest<GitHubPullRequest>(
    `/repos/${repo}/pulls/${prNumber}`,
  );
  for (let i = 0; i < MERGEABLE_POLL_MAX_ATTEMPTS; i++) {
    const state = String(latest.mergeable_state ?? "").toLowerCase();
    if (latest.mergeable !== null && state !== PR_MERGEABLE_STATE_UNKNOWN) {
      return latest;
    }
    await sleep(MERGEABLE_POLL_INTERVAL_MS);
    latest = await gh.rest<GitHubPullRequest>(
      `/repos/${repo}/pulls/${prNumber}`,
    );
  }
  return latest;
}

function hasConfiguredAnthropicAuth(): boolean {
  try {
    resolveAnthropicAuth(process.env, config.anthropic.oidc);
    return true;
  } catch {
    return false;
  }
}

async function escalateMergeFailureToWait(
  linkedIssueNum: number | null,
  reasonMessage: string,
): Promise<never> {
  console.warn(
    `[promote-release] Escalating PR #${prNumber} to Wait: ${reasonMessage}`,
  );
  await gh.setGateLabelOnPr(repo, prNumber, false);
  if (linkedIssueNum) {
    await gh.syncIssueKanban({
      repo,
      issueNumber: linkedIssueNum,
      board: config.board,
      statusKey: "wait",
    });
    const runUrl = `${process.env.GITHUB_SERVER_URL || GITHUB_WEB_BASE_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
    await gh.commentIssue(
      repo,
      linkedIssueNum,
      `⏸️ **PR #${prNumber} の自動マージを保留し \`Wait\` へ移動しました**: ${reasonMessage}\n（実行ログ: ${runUrl}）`,
    );
  }
  process.exit(0);
}

function trySquashMergePr(): boolean {
  try {
    sh(
      `GH_TOKEN="${token}" gh pr merge "${prNumber}" --repo "${repo}" --squash --delete-branch`,
    );
    return true;
  } catch (err) {
    console.warn(`[promote-release] Direct squash merge failed:`, err);
    return false;
  }
}

/**
 * GitHub's `Closes #N` auto-close only fires on merges into the default branch.
 * When a child PR is merged into another base (e.g. `ai/project-<N>`), explicitly close
 * the linked issue so kanban-sync's `closed` event settles it into `Release`.
 * Failures are logged as warnings only; the merge itself has already succeeded.
 */
async function closeLinkedIssueIfMergedOutsideDefaultBranch(
  linkedIssueNum: number | null,
  mergedBaseBranch: string,
): Promise<void> {
  if (!linkedIssueNum) return;
  try {
    const defaultBranch = await gh.getDefaultBranch(repo);
    if (
      !shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: mergedBaseBranch,
        defaultBranch,
      })
    ) {
      return;
    }
    const latestIssue = await gh.getIssue(repo, linkedIssueNum);
    if (String(latestIssue.state ?? "").toLowerCase() !== "open") {
      return;
    }
    await gh.updateIssue(repo, linkedIssueNum, {
      state: "closed",
      state_reason: "completed",
    });
    console.log(
      `[promote-release] Closed linked issue #${linkedIssueNum} explicitly because PR #${prNumber} was merged into non-default branch "${mergedBaseBranch}".`,
    );
  } catch (err) {
    console.warn(
      `[promote-release] Failed to explicitly close linked issue #${linkedIssueNum} after merging PR #${prNumber} into "${mergedBaseBranch}":`,
      err,
    );
  }
}

const pr = await fetchPullRequestWithMergeability();
const labelNames = extractLabelNames(pr.labels || []);
const linkedIssueNumber = extractLinkedIssueNumber(pr.body);

let linkedIssueTitle = pr.title || "";
let linkedIssueBody = "";
let linkedIssueLabels: string[] = [];
if (linkedIssueNumber) {
  const linkedIssue = await gh.getIssue(repo, linkedIssueNumber);
  linkedIssueTitle = linkedIssue.title || linkedIssueTitle;
  linkedIssueBody = linkedIssue.body || "";
  linkedIssueLabels = extractLabelNames(linkedIssue.labels);
}

const decision = evaluateReleasePromotion({
  prState: pr.state,
  labelNames,
  linkedIssueLabels,
  aiLabel: config.aiLabel,
});

if (!decision.shouldPromote) {
  console.log(
    `[promote-release] Skipping auto-release for PR #${prNumber}: ${decision.reason}`,
  );
  if (decision.escalateToWait && linkedIssueNumber) {
    await gh.syncIssueKanban({
      repo,
      issueNumber: linkedIssueNumber,
      board: config.board,
      statusKey: "wait",
    });
  }
  process.exit(0);
}

const mergeAction = evaluateMergeConflictAction({
  mergeable: pr.mergeable,
  mergeableState: pr.mergeable_state,
  autoRebaseOnConflict: config.guardrails.autoRebaseOnConflict,
});
console.log(`[promote-release] PR #${prNumber}: ${mergeAction.reason}`);

if (mergeAction.action === "escalate_wait") {
  await escalateMergeFailureToWait(linkedIssueNumber, mergeAction.reason);
}

if (mergeAction.action === "merge_direct") {
  if (trySquashMergePr()) {
    if (linkedIssueNumber) {
      await gh.syncIssueKanban({
        repo,
        issueNumber: linkedIssueNumber,
        board: config.board,
        statusKey: "release",
      });
    }
    await closeLinkedIssueIfMergedOutsideDefaultBranch(
      linkedIssueNumber,
      pr.base.ref,
    );
    process.exit(0);
  }

  if (!config.guardrails.autoRebaseOnConflict) {
    await escalateMergeFailureToWait(
      linkedIssueNumber,
      "ベースブランチとの競合またはブランチ保護制約により自動マージできませんでした（`guardrails.autoRebaseOnConflict: false`）。手動でコンフリクト解消・マージを行ってください。",
    );
  }
  console.log(
    `[promote-release] Direct merge failed; falling back to automatic rebase onto "${pr.base.ref}".`,
  );
}

// Attempt automatic rebase onto latest base branch (+ optional AI conflict resolution)
const baseBranch = pr.base.ref;
const headBranch = pr.head.ref;

try {
  const commitIdentity = await gh.resolveCommitIdentity(
    process.env.GH_APP_SLUG,
  );
  sh(`git config user.name "${commitIdentity.name}"`);
  sh(`git config user.email "${commitIdentity.email}"`);

  sh(`git fetch origin "${baseBranch}" "${headBranch}"`);
  sh(`git checkout -B "${headBranch}" "origin/${headBranch}"`);

  let rebaseClean = false;
  try {
    sh(`git rebase "origin/${baseBranch}"`);
    rebaseClean = true;
  } catch {
    rebaseClean = false;
  }

  let usedAiConflictResolution = false;
  if (!rebaseClean) {
    const conflictedFiles = shCapture("git diff --name-only --diff-filter=U")
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean);

    const aiResolution = canAttemptAiConflictResolution({
      conflictedFiles,
      protectedGlobs: config.guardrails.protectedGlobs,
      hasAnthropicAuth: hasConfiguredAnthropicAuth(),
    });

    if (!aiResolution.allowed) {
      try {
        sh("git rebase --abort");
      } catch {
        // Ignore abort cleanup error
      }
      const fileList =
        conflictedFiles.length > 0
          ? `（競合ファイル: \`${conflictedFiles.join("`, `")}\`）`
          : "";
      await escalateMergeFailureToWait(
        linkedIssueNumber,
        `最新 \`${baseBranch}\` ブランチとのリベース時にコンフリクトが発生しました${fileList}。${aiResolution.reason}`,
      );
    }

    setupPackageManagerAndDeps(config);
    ensureClaudeCliInstalled();

    const conflictPrompt = renderPrompt("conflict-resolver.md", {
      PR_NUMBER: prNumber,
      BASE_BRANCH: baseBranch,
      ISSUE_NUMBER: linkedIssueNumber ?? "N/A",
      ISSUE_TITLE: linkedIssueTitle,
      ISSUE_BODY: linkedIssueBody || "(関連Issue本文なし)",
      CONFLICTED_FILES_LIST: conflictedFiles.map((f) => `- \`${f}\``).join("\n"),
      REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
    });

    await runClaudeAgent({
      prompt: conflictPrompt,
      allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
      maxTurns: CLAUDE_MAX_TURNS.CONFLICT_RESOLVER,
      oidcConfig: config.anthropic.oidc,
    });

    for (const filePath of conflictedFiles) {
      const content = readFileSync(filePath, "utf8");
      if (hasUnresolvedConflictMarkers(content)) {
        throw new Error(
          `Unresolved conflict markers remain in "${filePath}" after AI resolution.`,
        );
      }
    }

    sh("git add -A");
    sh(`GIT_EDITOR=true git rebase --continue`);

    const remainingUnmerged = shCapture("git diff --name-only --diff-filter=U");
    if (remainingUnmerged) {
      throw new Error(
        `Unmerged files still remain after rebase --continue: ${remainingUnmerged}`,
      );
    }
    usedAiConflictResolution = true;
  } else {
    setupPackageManagerAndDeps(config);
  }

  // Re-verify quality gates and mechanical diff guardrails on the rebased branch
  runQualityGates(config);

  const numstatOutput = shCapture(
    `git diff --numstat "origin/${baseBranch}...HEAD"`,
  );
  const rawDiffOutput = shCapture(`git diff "origin/${baseBranch}...HEAD"`);
  const guardrailCheck = evaluateDiffGuardrails({
    numstatOutput,
    rawDiffOutput,
    config,
  });
  if (!guardrailCheck.passed) {
    throw new Error(
      `Post-rebase diff violated guardrails: ${guardrailCheck.violations.join("; ")}`,
    );
  }

  sh(`git push --force-with-lease origin "${headBranch}"`);
  await sleep(POST_REBASE_PUSH_SETTLE_MS);

  if (trySquashMergePr()) {
    if (linkedIssueNumber) {
      const modeLabel = usedAiConflictResolution
        ? "競合箇所を自動解消してリベース"
        : "最新ベースブランチへ自動リベース";
      await gh.commentIssue(
        repo,
        linkedIssueNumber,
        `🔄 **PR #${prNumber} を \`${baseBranch}\` 最新コミットへ${modeLabel}し、全品質ゲート＆ガードレール再検証を通過したため自動マージしました**。`,
      );
      await gh.syncIssueKanban({
        repo,
        issueNumber: linkedIssueNumber,
        board: config.board,
        statusKey: "release",
      });
    }
    await closeLinkedIssueIfMergedOutsideDefaultBranch(
      linkedIssueNumber,
      baseBranch,
    );
    process.exit(0);
  }

  await escalateMergeFailureToWait(
    linkedIssueNumber,
    `最新 \`${baseBranch}\` へのリベース＆品質ゲート検証・Push は完了しましたが、ブランチ保護ルール（再承認必須またはステータスチェック待機）により即時マージできませんでした。PR #${prNumber} を確認のうえ再度 Approve またはマージしてください。`,
  );
} catch (rebaseErr) {
  try {
    sh("git rebase --abort");
  } catch {
    // Ignore abort cleanup error
  }
  const detail =
    rebaseErr instanceof Error ? rebaseErr.message : String(rebaseErr);
  await escalateMergeFailureToWait(
    linkedIssueNumber,
    `最新 \`${baseBranch}\` への自動リベースまたは競合解消後の品質ゲート検証に失敗しました（詳細: ${detail}）。手動でのコンフリクト解消・確認をお願いします。`,
  );
}
