#!/usr/bin/env node
import { loadRepoConfig } from "../core/config-loader.ts";
import { DEFAULT_CONFIG_PATH } from "../core/constants.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import { sh } from "../core/shell-runner.ts";
import {
  evaluateReleasePromotion,
  extractLinkedIssueNumber,
} from "../policies/risk-policy.ts";
import type { GitHubPullRequest } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const prNumber = Number(process.env.STAGE_PR_NUMBER);
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const pr = await gh.rest<GitHubPullRequest>(`/repos/${repo}/pulls/${prNumber}`);
const labelNames = extractLabelNames(pr.labels || []);
const linkedIssueNumber = extractLinkedIssueNumber(pr.body);

let linkedIssueLabels: string[] = [];
if (linkedIssueNumber) {
  const linkedIssue = await gh.getIssue(repo, linkedIssueNumber);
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

// Merge PR and advance Kanban to Release (final automated forward status; Done is owned by humans)
sh(
  `GH_TOKEN="${token}" gh pr merge "${prNumber}" --repo "${repo}" --squash --delete-branch`,
);

if (linkedIssueNumber) {
  await gh.syncIssueKanban({
    repo,
    issueNumber: linkedIssueNumber,
    board: config.board,
    statusKey: "release",
  });
}
