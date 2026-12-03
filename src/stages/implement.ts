#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { runClaudeAgent } from "../core/claude-runner.ts";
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
import { evaluateImplementationEligibility } from "../policies/risk-policy.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const issueNumber = Number(process.env.STAGE_ISSUE_NUMBER);
const projectNumber = process.env.STAGE_PROJECT_NUMBER || "";
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const token = process.env.PROJECT_PAT ?? "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const { issue } = await gh.syncIssueKanban({
  repo,
  issueNumber,
  projectOwner: config.projectOwner,
  projectNumber,
  status: "Inprogress",
});

const labelNames = extractLabelNames(issue.labels);
const eligibility = evaluateImplementationEligibility(labelNames);

if (!eligibility.eligible) {
  console.log(`[implement] Skipping implementation: ${eligibility.reason}`);
  await gh.commentIssue(
    repo,
    issueNumber,
    `⏸️ **AI自動実装スキップ**: \`impact:low\` かつ \`severity:low\` のタスクのみ自動実装対象です（現在: \`${labelNames.join(", ")}\`）。人間が実装するか、タスクを小さく分割して再度 \`status:inprogress\` を付与してください。`,
  );
  process.exit(0);
}

setupPackageManagerAndDeps(config);
ensureClaudeCliInstalled();

const defaultBranch =
  shCapture("git remote show origin | sed -n '/HEAD branch/s/.*: //p'") ||
  "develop";
const branchName = `ai/issue-${issueNumber}`;
sh(`git checkout -B "${branchName}" "origin/${defaultBranch}"`);

const prompt = renderPrompt("implementer.md", {
  ISSUE_NUMBER: issueNumber,
  ISSUE_TITLE: issue.title || "",
  ISSUE_BODY: issue.body || "",
  REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
  CMD_LINT: config.commands.lint,
  CMD_TYPECHECK: config.commands.typecheck,
  CMD_BUILD: config.commands.build,
  CMD_TEST: config.commands.test,
});

runClaudeAgent({
  prompt,
  allowedTools: "Read,Write,Edit,MultiEdit,Glob,Grep,Bash",
  maxTurns: 25,
});

runQualityGates(config);

const statusPorcelain = shCapture("git status --porcelain");
if (!statusPorcelain) {
  await gh.commentIssue(
    repo,
    issueNumber,
    "⚠️ Claude Code による実行が完了しましたが、コード差分が発生しませんでした。仕様書の内容をご確認ください。",
  );
  process.exit(1);
}

sh('git config user.name "ai-loop-bot"');
sh('git config user.email "ai-loop-bot@users.noreply.github.com"');
sh("git add -A");
const safeTitle = String(issue.title || "").replace(/"/g, "'");
sh(`git commit -m "feat: implement #${issueNumber} (${safeTitle})"`);
sh(`git push --force-with-lease origin "${branchName}"`);

const existingPrNum = shCapture(
  `GH_TOKEN="${token}" gh pr list --repo "${repo}" --head "${branchName}" --json number --jq '.[0].number // empty'`,
);

if (!existingPrNum) {
  const prBodyPath = `${process.env.RUNNER_TEMP || "/tmp"}/pr-body-${issueNumber}.md`;
  writeFileSync(
    prBodyPath,
    renderMarkdownTemplate("pr-body.md", { ISSUE_NUMBER: issueNumber }),
    "utf8",
  );
  const reviewerFlag =
    config.reviewers.length > 0
      ? `--reviewer "${config.reviewers.join(",")}"`
      : "";
  sh(
    `GH_TOKEN="${token}" gh pr create --repo "${repo}" --base "${defaultBranch}" --head "${branchName}" --title "feat: ${safeTitle} (#${issueNumber})" --body-file "${prBodyPath}" ${reviewerFlag}`,
  );
}

await gh.syncIssueKanban({
  repo,
  issueNumber,
  projectOwner: config.projectOwner,
  projectNumber,
  status: "Review",
});
