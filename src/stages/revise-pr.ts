#!/usr/bin/env node
import { runClaudeAgent, runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_JUDGE,
  DEFAULT_CONFIG_PATH,
  GITHUB_WEB_BASE_URL,
  MAX_PROMPT_DIFF_CHARS,
  REVIEW_STATE_CHANGES_REQUESTED,
} from "../core/constants.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import { postRevisionSummary } from "../core/revision-summary-poster.ts";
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
  renderPrompt,
} from "../core/template-engine.ts";
import {
  evaluateReviewRevisionEligibility,
  extractLinkedIssueNumber,
  formatHumanIssueComments,
  formatPullRequestReviewFeedback,
  isBotLogin,
} from "../policies/risk-policy.ts";
import type {
  AcceptanceCheckOutput,
  GitHubPullRequest,
} from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const prNumber = Number(process.env.STAGE_PR_NUMBER);
const targetReviewId = process.env.STAGE_REVIEW_ID
  ? Number(process.env.STAGE_REVIEW_ID)
  : null;
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const [prData, reviews, inlineComments] = await Promise.all([
  gh.rest<GitHubPullRequest>(`/repos/${repo}/pulls/${prNumber}`),
  gh.listPullRequestReviews(repo, prNumber),
  gh.listPullRequestReviewComments(repo, prNumber),
]);

const prLabels = extractLabelNames(prData.labels || []);
const linkedIssueNumber = extractLinkedIssueNumber(prData.body);

let linkedIssueTitle = prData.title || "";
let linkedIssueBody = "";
let linkedIssueLabels: string[] = [];
let linkedIssueHumanComments = "(補足コメントなし)";
if (linkedIssueNumber) {
  const [linkedIssue, issueComments] = await Promise.all([
    gh.getIssue(repo, linkedIssueNumber),
    gh.listIssueComments(repo, linkedIssueNumber),
  ]);
  linkedIssueTitle = linkedIssue.title || linkedIssueTitle;
  linkedIssueBody = linkedIssue.body || "";
  linkedIssueLabels = extractLabelNames(linkedIssue.labels);
  linkedIssueHumanComments = formatHumanIssueComments(issueComments);
}

const decision = evaluateReviewRevisionEligibility({
  prState: prData.state,
  prLabels,
  linkedIssueLabels,
  reviews,
  inlineComments,
  targetReviewId,
  maxReviewIterations: config.guardrails.maxReviewIterations,
  aiLabel: config.aiLabel,
});

if (!decision.shouldRevise) {
  console.log(
    `[revise-pr] Skipping revision for PR #${prNumber}: ${decision.reason}`,
  );
  if (decision.escalateToWait) {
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
        `⏸️ **PR #${prNumber} の自動手直しを保留し \`Wait\` へ移動しました**: ${decision.reason}`,
      );
    }
  }
  process.exit(0);
}

const reviewFeedbackMarkdown = formatPullRequestReviewFeedback({
  reviews,
  inlineComments,
  targetReviewId,
});

// Transition InReview -> InProgress and clear previous gate verdict label while revising
await gh.clearGateLabelsOnPr(repo, prNumber);
if (linkedIssueNumber) {
  await gh.syncIssueKanban({
    repo,
    issueNumber: linkedIssueNumber,
    board: config.board,
    statusKey: "inprogress",
  });
}

try {
  setupPackageManagerAndDeps(config);
  ensureClaudeCliInstalled();

  const baseBranch = prData.base.ref;
  const headBranch = prData.head.ref;
  sh(`git fetch origin "${baseBranch}" "${headBranch}"`);
  sh(`git checkout -B "${headBranch}" "origin/${headBranch}"`);

  // Snapshot any pre-existing linter formatting diffs on untouched files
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
      // Ignore baseline lint failures
    } finally {
      sh("git checkout -- .");
    }
  }

  const currentPrDiff = shCapture(
    `git diff "origin/${baseBranch}...HEAD"`,
  ).slice(0, MAX_PROMPT_DIFF_CHARS);

  const prompt = renderPrompt("pr-reviser.md", {
    PR_NUMBER: prNumber,
    ISSUE_NUMBER: linkedIssueNumber ?? "N/A",
    ISSUE_TITLE: linkedIssueTitle,
    ISSUE_BODY: linkedIssueBody || "(関連Issue本文なし)",
    HUMAN_COMMENTS: linkedIssueHumanComments,
    ITERATION: decision.iteration,
    MAX_ITERATIONS: decision.maxIterations,
    REVIEW_FEEDBACK_MARKDOWN: reviewFeedbackMarkdown,
    CURRENT_PR_DIFF: currentPrDiff,
    REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
    CMD_LINT: config.commands.lint,
    CMD_TYPECHECK: config.commands.typecheck,
    CMD_BUILD: config.commands.build,
    CMD_TEST: config.commands.test,
  });

  await runClaudeAgent({
    prompt,
    allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
    maxTurns: CLAUDE_MAX_TURNS.PR_REVISER,
    oidcConfig: config.anthropic.oidc,
  });

  runQualityGates(config);

  for (const [filePath, baselineDiff] of preExistingLintDiffs.entries()) {
    const currentDiff = shCapture(`git diff -- "${filePath}"`);
    if (currentDiff && currentDiff === baselineDiff) {
      sh(`git checkout -- "${filePath}"`);
    }
  }

  const statusPorcelain = shCapture("git status --porcelain");
  if (!statusPorcelain) {
    throw new Error(
      "No code changes were produced to address the review feedback (protected path constraint or unresolvable request).",
    );
  }

  const commitIdentity = await gh.resolveCommitIdentity(
    process.env.GH_APP_SLUG,
  );
  sh(`git config user.name "${commitIdentity.name}"`);
  sh(`git config user.email "${commitIdentity.email}"`);
  sh("git add -A");
  sh(
    `git commit -m "fix: address review feedback on #${prNumber} (round ${decision.iteration}/${decision.maxIterations})"`,
  );
  sh(`git push --force-with-lease origin "${headBranch}"`);

  // Re-request review from the reviewer who requested changes + configured reviewers
  const targetReview = targetReviewId
    ? reviews.find((r) => r.id === targetReviewId)
    : reviews
        .filter(
          (r) =>
            String(r.state ?? "").toUpperCase() ===
              REVIEW_STATE_CHANGES_REQUESTED &&
            !isBotLogin(r.user?.login, r.user?.type),
        )
        .at(-1);
  const reviewersToNotify = [
    ...(targetReview?.user?.login ? [targetReview.user.login] : []),
    ...config.reviewers,
  ];
  await postRevisionSummary({
    gh, repo, prNumber, config, targetReview, targetReviewId, inlineComments, reviewFeedbackMarkdown,
    iteration: decision.iteration, maxIterations: decision.maxIterations, logPrefix: "[revise-pr]",
  });
  await gh.requestPullRequestReviewers(repo, prNumber, reviewersToNotify);

  if (linkedIssueNumber) {
    const latestIssue = await gh.getIssue(repo, linkedIssueNumber);
    const workingBody = latestIssue.body ?? "";
    const uncheckedItems = extractUncheckedChecklistItems(workingBody);

    if (uncheckedItems.length > 0) {
      const implementedDiff = shCapture(
        `git diff "origin/${baseBranch}...HEAD"`,
      ).slice(0, MAX_PROMPT_DIFF_CHARS);
      const checkPrompt = renderPrompt("acceptance-checker.md", {
        ISSUE_NUMBER: linkedIssueNumber,
        ISSUE_TITLE: latestIssue.title || "",
        ISSUE_BODY: workingBody,
        HUMAN_COMMENTS: linkedIssueHumanComments,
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
      const updatedBody = applyVerifiedChecklistIndices(
        workingBody,
        verifiedIndices,
      );
      if (updatedBody !== workingBody) {
        await gh.updateIssue(repo, linkedIssueNumber, { body: updatedBody });
      }
    }

    await gh.commentIssue(
      repo,
      linkedIssueNumber,
      `🔄 **PR #${prNumber} のレビュー指摘（Round ${decision.iteration}/${decision.maxIterations}）を反映して Push しました**: ステータスを \`InReview\` へ戻し、実差分ゲート（関門②）の再監査を実行します。`,
    );

    await gh.syncIssueKanban({
      repo,
      issueNumber: linkedIssueNumber,
      board: config.board,
      statusKey: "inreview",
    });
  }
} catch (err) {
  console.error("[revise-pr] Autonomous PR revision failed; escalating to Wait:", err);
  await gh.setGateLabelOnPr(repo, prNumber, false);
  const runUrl = `${process.env.GITHUB_SERVER_URL || GITHUB_WEB_BASE_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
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
      `⚠️ **PR #${prNumber} のレビュー手直し中または品質ゲートで問題が発生したため \`Wait\` へ移動しました**: 保護パスの変更が必要な指摘である場合など、人間側での判断・対応をお願いします（実行ログ: ${runUrl}）。`,
    );
  }
  process.exit(1);
}
