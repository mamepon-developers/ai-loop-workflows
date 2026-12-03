#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import { createGitHubClient } from "../core/github-client.ts";
import {
  ensureClaudeCliInstalled,
  setupPackageManagerAndDeps,
  sh,
  shCapture,
} from "../core/shell-runner.ts";
import { renderPrompt } from "../core/template-engine.ts";
import { evaluateDiscoveryQuota } from "../policies/risk-policy.ts";
import type { GitHubIssue, IssueDiscoveryOutput } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const projectNumber = process.env.STAGE_PROJECT_NUMBER || "";
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const discoverOnly = process.env.STAGE_DISCOVER_ONLY === "true";
const token = process.env.PROJECT_PAT ?? "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

async function collectTargetReleaseIssues(): Promise<number[]> {
  const releaseIssues = await gh.rest<GitHubIssue[]>(
    `/repos/${repo}/issues?state=all&labels=${encodeURIComponent("status:release")}&per_page=10`,
  );
  const numbers = releaseIssues
    .filter((i) => !i.pull_request)
    .map((i) => i.number);

  if (numbers.length > 0) return numbers;

  const commitMsg = shCapture("git log -1 --pretty=%B");
  const match = commitMsg.match(/#(\d+)/);
  return match ? [Number(match[1])] : [];
}

function runDeployAndSmokeVerification(): void {
  if (config.commands.smokeTest) {
    sh(config.commands.smokeTest);
  } else {
    setupPackageManagerAndDeps(config);
    sh(config.commands.build);
  }

  const sshHost = process.env.DEPLOY_SSH_HOST || "";
  const sshKey = process.env.DEPLOY_SSH_KEY || "";
  if (sshHost && sshKey) {
    const keyPath = `${process.env.RUNNER_TEMP || "/tmp"}/deploy_ssh_key`;
    writeFileSync(keyPath, sshKey, { mode: 0o600 });
    const sshUser = process.env.DEPLOY_SSH_USER || "ubuntu";
    const targetBranch = process.env.GITHUB_REF_NAME || "develop";
    const remoteCmd =
      process.env.DEPLOY_SSH_COMMAND ||
      `cd /opt/magigyaguchan && git pull origin "${targetBranch}" && docker compose -f environment/production/docker-compose.yml up -d --build`;
    sh(
      `ssh -i "${keyPath}" -o StrictHostKeyChecking=accept-new "${sshUser}@${sshHost}" "${remoteCmd}"`,
    );
  }
}

if (!discoverOnly) {
  const targetIssues = await collectTargetReleaseIssues();
  try {
    runDeployAndSmokeVerification();

    for (const num of targetIssues) {
      await gh.commentIssue(
        repo,
        num,
        "🚀 Production ビルド＆疎通ヘルスチェックが完了し、正常にリリースされました。Status を **Done** に移動します。",
      );
      await gh.updateIssue(repo, num, { state: "closed" });
      await gh.syncIssueKanban({
        repo,
        issueNumber: num,
        projectOwner: config.projectOwner,
        projectNumber,
        status: "Done",
      });
    }
  } catch (err) {
    console.error("[deploy-and-discover] Deployment or smoke verification failed:", err);
    const runUrl = `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
    for (const num of targetIssues) {
      await gh.updateIssue(repo, num, { state: "open" });
      await gh.commentIssue(
        repo,
        num,
        `❌ **デプロイまたは疎通検証に失敗しました**: Status を \`Inprogress\` に差し戻しました。Actions 実行ログ（${runUrl}）を確認してください。`,
      );
      await gh.syncIssueKanban({
        repo,
        issueNumber: num,
        projectOwner: config.projectOwner,
        projectNumber,
        status: "Inprogress",
      });
    }
    process.exit(1);
  }
}

const openAiBacklog = await gh.rest<GitHubIssue[]>(
  `/repos/${repo}/issues?state=open&labels=${encodeURIComponent("ai-discovered,status:backlog")}&per_page=20`,
);
const quota = evaluateDiscoveryQuota({
  loopConfig: config.loop,
  openAiBacklogCount: openAiBacklog.filter((i) => !i.pull_request).length,
});

if (!quota.shouldDiscover) {
  console.log(`[deploy-and-discover] Skipping autonomous issue discovery: ${quota.reason}`);
  process.exit(0);
}

const recentIssues = await gh.rest<GitHubIssue[]>(
  `/repos/${repo}/issues?state=all&per_page=25`,
);
const recentTitles = recentIssues
  .filter((i) => !i.pull_request)
  .map((i) => `- ${i.title}`)
  .join("\n");

ensureClaudeCliInstalled();

const discoverPrompt = renderPrompt("issue-discoverer.md", {
  FOCUS_AREAS:
    config.loop.focusAreas.join(", ") || "リポジトリ全体（保護パスを除く）",
  REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
  RECENT_ISSUES_LIST: recentTitles || "(なし)",
});

const discovery = runClaudeJson<IssueDiscoveryOutput>({
  prompt: discoverPrompt,
  allowedTools: "Read,Glob,Grep",
  maxTurns: 12,
});

const newTitle = String(discovery.title ?? "").trim();
if (newTitle) {
  const created = await gh.createIssue(repo, {
    title: newTitle,
    body: "",
    labels: ["ai-discovered"],
  });
  console.log(
    `[deploy-and-discover] Created next loop Issue #${created.number}: ${created.html_url}`,
  );
}
