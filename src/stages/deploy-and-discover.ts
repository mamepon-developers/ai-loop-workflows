#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import {
  ensureClaudeCliInstalled,
  setupPackageManagerAndDeps,
  sh,
  shCapture,
} from "../core/shell-runner.ts";
import { renderPrompt } from "../core/template-engine.ts";
import {
  evaluateDiscoveryQuota,
  hasAiLabel,
} from "../policies/risk-policy.ts";
import type { GitHubIssue, IssueDiscoveryOutput } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const discoverOnly = process.env.STAGE_DISCOVER_ONLY === "true";
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

async function collectTargetReleaseIssues(): Promise<number[]> {
  const releaseIssues = await gh.rest<GitHubIssue[]>(
    `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(`status:release,${config.aiLabel}`)}&per_page=10`,
  );
  const numbers = releaseIssues
    .filter((i) => !i.pull_request)
    .map((i) => i.number);

  if (numbers.length > 0) return numbers;

  const commitMsg = shCapture("git log -1 --pretty=%B");
  const match = commitMsg.match(/#(\d+)/);
  if (!match) return [];

  const candidateNum = Number(match[1]);
  try {
    const candidateIssue = await gh.getIssue(repo, candidateNum);
    const candidateLabels = extractLabelNames(candidateIssue.labels);
    if (
      !candidateIssue.pull_request &&
      hasAiLabel(candidateLabels, config.aiLabel)
    ) {
      return [candidateNum];
    }
  } catch {
    // Ignore if commit reference is a PR or non-existent issue
  }
  return [];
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
  const remoteCmd = process.env.DEPLOY_SSH_COMMAND || "";
  if (sshHost && sshKey && remoteCmd) {
    const keyPath = `${process.env.RUNNER_TEMP || "/tmp"}/deploy_ssh_key`;
    writeFileSync(keyPath, sshKey, { mode: 0o600 });
    const sshUser = process.env.DEPLOY_SSH_USER || "ubuntu";
    sh(
      `ssh -i "${keyPath}" -o StrictHostKeyChecking=accept-new "${sshUser}@${sshHost}" "${remoteCmd}"`,
    );
  }
}

if (!discoverOnly) {
  const targetIssues = await collectTargetReleaseIssues();
  try {
    runDeployAndSmokeVerification();

    // Note: AI automatic status progression ends at `Release`.
    // Keep Status as `Release` (do NOT move to `Done` or close the issue automatically) so humans finalize Done.
    for (const num of targetIssues) {
      await gh.commentIssue(
        repo,
        num,
        "🚀 **Release デプロイ＆疎通ヘルスチェック検証に成功しました**: AI による自動進行は `Release` まで完了しました。最終確認のうえ、人間側で **`Done`** へ移動・クローズしてください。",
      );
      await gh.syncIssueKanban({
        repo,
        issueNumber: num,
        board: config.board,
        statusKey: "release",
      });
    }
  } catch (err) {
    console.error("[deploy-and-discover] Deployment or smoke verification failed; escalating to Wait:", err);
    const runUrl = `${process.env.GITHUB_SERVER_URL || "https://github.com"}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
    for (const num of targetIssues) {
      await gh.commentIssue(
        repo,
        num,
        `❌ **Release デプロイまたは疎通検証で問題が発生したため \`Wait\` に移動しました**: 人間の確認・判断をお願いします（実行ログ: ${runUrl}）。`,
      );
      await gh.syncIssueKanban({
        repo,
        issueNumber: num,
        board: config.board,
        statusKey: "wait",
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

const discovery = await runClaudeJson<IssueDiscoveryOutput>({
  prompt: discoverPrompt,
  allowedTools: "Read,Glob,Grep",
  maxTurns: 12,
  oidcConfig: config.anthropic.oidc,
});

const newTitle = String(discovery.title ?? "").trim();
if (newTitle) {
  const created = await gh.createIssue(repo, {
    title: newTitle,
    body: "",
    labels: [config.aiLabel, "ai-discovered"],
  });
  console.log(
    `[deploy-and-discover] Created next loop Issue #${created.number}: ${created.html_url}`,
  );
}
