#!/usr/bin/env node
import { loadRepoConfig } from "../core/config-loader.ts";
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
const projectNumber = process.env.STAGE_PROJECT_NUMBER || "";
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const token = process.env.PROJECT_PAT ?? "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const pr = await gh.rest<GitHubPullRequest>(`/repos/${repo}/pulls/${prNumber}`);
const labelNames = extractLabelNames(pr.labels || []);

const decision = evaluateReleasePromotion({
  prState: pr.state,
  labelNames,
});

if (!decision.shouldPromote) {
  console.log(
    `[promote-release] Skipping auto-release for PR #${prNumber}: ${decision.reason}`,
  );
  process.exit(0);
}

const linkedIssueNumber = extractLinkedIssueNumber(pr.body);
if (linkedIssueNumber) {
  await gh.syncIssueKanban({
    repo,
    issueNumber: linkedIssueNumber,
    projectOwner: config.projectOwner,
    projectNumber,
    status: "Release",
  });
}

sh(
  `GH_TOKEN="${token}" gh pr merge "${prNumber}" --repo "${repo}" --squash --delete-branch`,
);
