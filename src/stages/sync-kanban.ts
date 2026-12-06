#!/usr/bin/env node
import { loadRepoConfig } from "../core/config-loader.ts";
import {
  DEFAULT_CONFIG_PATH,
  ISSUE_EVENT_CLOSED,
  ISSUE_EVENT_LABELED,
} from "../core/constants.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import { resolveKanbanSyncIntent } from "../policies/risk-policy.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const issueNumber = Number(process.env.STAGE_ISSUE_NUMBER);
const eventAction = process.env.STAGE_EVENT_ACTION ?? ISSUE_EVENT_LABELED;
const triggerLabel = process.env.STAGE_TRIGGER_LABEL ?? "";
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

const isClosedEvent =
  eventAction.trim().toLowerCase() === ISSUE_EVENT_CLOSED;

const [issue, issueEvents, hierarchy] = await Promise.all([
  gh.getIssue(repo, issueNumber),
  gh.listIssueEvents(repo, issueNumber),
  isClosedEvent
    ? gh.getIssueHierarchy(repo, issueNumber)
    : Promise.resolve(null),
]);
const currentLabels = extractLabelNames(issue.labels);

const intent = resolveKanbanSyncIntent({
  eventAction,
  triggerLabel,
  currentLabels,
  issueEvents,
  aiLabel: config.aiLabel,
  hasParent: hierarchy ? hierarchy.hasParent : Boolean(issue.parent_issue_url),
  subIssueCount: hierarchy
    ? hierarchy.subIssues.length
    : (issue.sub_issues_summary?.total ?? 0),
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
