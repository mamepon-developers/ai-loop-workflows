#!/usr/bin/env node
import { loadRepoConfig } from "../core/config-loader.mjs";
import { createGitHubClient } from "../core/github-client.mjs";
import { sh } from "../core/shell-runner.mjs";
import {
  evaluateReleasePromotion,
  extractLinkedIssueNumber,
} from "../policies/risk-policy.mjs";

const repo = process.env.GITHUB_REPOSITORY;
const prNumber = Number(process.env.STAGE_PR_NUMBER);
const projectNumber = process.env.STAGE_PROJECT_NUMBER || "";
const configPath = process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const token = process.env.PROJECT_PAT;

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const pr = await gh.rest(`/repos/${repo}/pulls/${prNumber}`);
const labelNames = (pr.labels || []).map((l) =>
  typeof l === "string" ? l : l.name,
);

const decision = evaluateReleasePromotion({
  prState: pr.state,
  labelNames,
});

if (!decision.shouldPromote) {
  console.log(`[stage-04] Skipping auto-release for PR #${prNumber}: ${decision.reason}`);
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
