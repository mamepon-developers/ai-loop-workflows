#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  DEFAULT_CONFIG_PATH,
  DEFAULT_SSH_DEPLOY_USER,
  DEFAULT_TEMP_DIR,
  GITHUB_WEB_BASE_URL,
  LABEL_AI_DISCOVERED,
  LABEL_STATUS_BACKLOG,
  LABEL_STATUS_RELEASE,
  PRIVATE_FILE_MODE,
  RECENT_ISSUES_DISCOVERY_LIMIT,
  RELEASE_ISSUES_QUERY_LIMIT,
} from "../core/constants.ts";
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
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const discoverOnly = process.env.STAGE_DISCOVER_ONLY === "true";
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

async function collectTargetReleaseIssues(): Promise<number[]> {
  const releaseIssues = await gh.rest<GitHubIssue[]>(
    `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(`${LABEL_STATUS_RELEASE},${config.aiLabel}`)}&per_page=${RELEASE_ISSUES_QUERY_LIMIT}`,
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
    const keyPath = `${process.env.RUNNER_TEMP || DEFAULT_TEMP_DIR}/deploy_ssh_key`;
    writeFileSync(keyPath, sshKey, { mode: PRIVATE_FILE_MODE });
    const sshUser = process.env.DEPLOY_SSH_USER || DEFAULT_SSH_DEPLOY_USER;
    sh(
      `ssh -i "${keyPath}" -o StrictHostKeyChecking=accept-new "${sshUser}@${sshHost}" "${remoteCmd}"`,
    );
  }
}

if (!discoverOnly) {
  const targetIssues = await collectTargetReleaseIssues();
  try {
    runDeployAndSmokeVerification();

    // Child sub-issues and parentless task issues finish at `Release`.
    // Sync Status to `Release` (which also auto-completes a parent `Project` to `Done` when all sub-issues reach `Release`) and close the task issue.
    for (const num of targetIssues) {
      await gh.commentIssue(
        repo,
        num,
        "🚀 **Release デプロイ＆疎通ヘルスチェック検証に成功しました**: タスクの終了定義である **`Release`** に到達したため、本 Issue を完了クローズしました。",
      );
      await gh.syncIssueKanban({
        repo,
        issueNumber: num,
        board: config.board,
        statusKey: "release",
      });
      await gh.updateIssue(repo, num, {
        state: "closed",
        state_reason: "completed",
      });
    }
  } catch (err) {
    console.error("[deploy-and-discover] Deployment or smoke verification failed; escalating to Wait:", err);
    const runUrl = `${process.env.GITHUB_SERVER_URL || GITHUB_WEB_BASE_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ""}`;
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
  `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(`${LABEL_AI_DISCOVERED},${LABEL_STATUS_BACKLOG}`)}&per_page=${AI_BACKLOG_ISSUES_QUERY_LIMIT}`,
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
  `/repos/${repo}/issues?state=all&per_page=${RECENT_ISSUES_DISCOVERY_LIMIT}`,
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
  OUTPUT_LANGUAGE: config.language,
});

const discovery = await runClaudeJson<IssueDiscoveryOutput>({
  prompt: discoverPrompt,
  allowedTools: CLAUDE_TOOLS_READONLY,
  maxTurns: CLAUDE_MAX_TURNS.ISSUE_DISCOVERER,
  oidcConfig: config.anthropic.oidc,
});

const newTitle = String(discovery.title ?? "").trim();
if (newTitle) {
  const created = await gh.createIssue(repo, {
    title: newTitle,
    body: "",
    labels: [config.aiLabel, LABEL_AI_DISCOVERED],
  });
  console.log(
    `[deploy-and-discover] Created next loop Issue #${created.number}: ${created.html_url}`,
  );
}
