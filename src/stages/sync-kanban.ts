#!/usr/bin/env node
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import { resolveKanbanSyncIntent } from "../policies/risk-policy.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const issueNumber = Number(process.env.STAGE_ISSUE_NUMBER);
const eventAction = process.env.STAGE_EVENT_ACTION ?? "labeled";
const triggerLabel = process.env.STAGE_TRIGGER_LABEL ?? "";
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const gh = createGitHubClient(token);
const config = loadRepoConfig(configPath);

const [issue, issueEvents] = await Promise.all([
  gh.getIssue(repo, issueNumber),
  gh.listIssueEvents(repo, issueNumber),
]);
const currentLabels = extractLabelNames(issue.labels);

const intent = resolveKanbanSyncIntent({
  eventAction,
  triggerLabel,
  currentLabels,
  issueEvents,
  aiLabel: config.aiLabel,
});

if (!intent.shouldSync) {
  console.log(
    `[sync-kanban] Skipping Issue #${issueNumber}: ${intent.reason}`,
  );
  process.exit(0);
}

console.log(`[sync-kanban] Issue #${issueNumber}: ${intent.reason}`);
await gh.syncIssueKanban({
  repo,
  issueNumber,
  board: config.board,
  statusKey: intent.statusKey,
  impact: intent.impact,
  severity: intent.severity,
});
