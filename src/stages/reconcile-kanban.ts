#!/usr/bin/env node
import {
  loadRepoConfig,
  normalizeReconcileMode,
} from "../core/config-loader.ts";
import {
  DEFAULT_CONFIG_PATH,
  GITHUB_MAX_PER_PAGE,
  LABEL_PREFIX_STATUS,
  RECONCILE_IN_FLIGHT_GRACE_MS,
} from "../core/constants.ts";
import {
  createGitHubClient,
  extractLabelNames,
} from "../core/github-client.ts";
import {
  evaluateKanbanDriftItem,
  extractRiskLevelsFromLabels,
} from "../policies/risk-policy.ts";
import type { BoardIssueSnapshot, GitHubIssue } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const configPath = process.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const modeOverride = (process.env.STAGE_RECONCILE_MODE ?? "").trim();
const dryRun = process.env.STAGE_DRY_RUN === "true";
const token = process.env.GH_TOKEN || process.env.PROJECT_PAT || "";

const config = loadRepoConfig(configPath);
const gh = createGitHubClient(token, {
  projectIntegration: {
    branches: config.branches,
    pullRequest: config.pullRequest.projectIntegration,
    reviewers: config.reviewers,
  },
});
const reconcileMode = modeOverride
  ? normalizeReconcileMode(modeOverride)
  : config.board.reconcileMode;

const [boardSnapshots, openIssuesRaw] = await Promise.all([
  gh.listBoardIssueSnapshots(repo, config.board),
  gh.rest<GitHubIssue[]>(
    `/repos/${repo}/issues?state=open&per_page=${GITHUB_MAX_PER_PAGE}`,
  ),
]);

const openIssues = openIssuesRaw.filter((i) => !i.pull_request);
const snapshotByIssueNumber = new Map<number, BoardIssueSnapshot>();
for (const snap of boardSnapshots) {
  snapshotByIssueNumber.set(snap.issueNumber, snap);
}

// Include any open repository Issue that carries a `status:*` label even if not yet on the board
for (const issue of openIssues) {
  if (snapshotByIssueNumber.has(issue.number)) continue;
  const labels = extractLabelNames(issue.labels);
  const hasStatus = labels.some((l) =>
    l.toLowerCase().startsWith(LABEL_PREFIX_STATUS),
  );
  if (!hasStatus) continue;
  snapshotByIssueNumber.set(issue.number, {
    itemId: "",
    issueNumber: issue.number,
    issueNodeId: issue.node_id,
    issueTitle: issue.title,
    issueState: issue.state,
    labels,
    boardStatusOptionName: "",
  });
}

const candidates = [...snapshotByIssueNumber.values()].filter(
  (item) => item.issueState.toLowerCase() === "open",
);

console.log(
  `[reconcile-kanban] Evaluating ${candidates.length} open issue(s) on "${repo}" (mode=${reconcileMode}, dryRun=${dryRun}).`,
);

let updatedBoardToLabel = 0;
let updatedLabelToBoard = 0;

for (const candidate of candidates) {
  // Fast pre-check without fetching issue events when already aligned with <= 1 status label
  const preCheck = evaluateKanbanDriftItem({
    issueNumber: candidate.issueNumber,
    issueState: candidate.issueState,
    currentLabels: candidate.labels,
    boardStatusOptionName: candidate.boardStatusOptionName,
    boardStatusUpdatedAt: candidate.boardStatusUpdatedAt,
    statuses: config.board.statuses,
    reconcileMode,
    graceMs: 0,
  });

  if (preCheck.direction === "none") {
    continue;
  }

  // Fetch chronological issue events only for drifted candidates to resolve latest label & grace window
  const issueEvents = await gh.listIssueEvents(repo, candidate.issueNumber);
  const decision = evaluateKanbanDriftItem({
    issueNumber: candidate.issueNumber,
    issueState: candidate.issueState,
    currentLabels: candidate.labels,
    issueEvents,
    boardStatusOptionName: candidate.boardStatusOptionName,
    boardStatusUpdatedAt: candidate.boardStatusUpdatedAt,
    statuses: config.board.statuses,
    reconcileMode,
    graceMs: modeOverride ? 0 : RECONCILE_IN_FLIGHT_GRACE_MS,
  });

  if (decision.direction === "none" || !decision.targetStatusKey) {
    console.log(`[reconcile-kanban] ${decision.reason}`);
    continue;
  }

  console.log(`[reconcile-kanban] ${decision.reason}`);
  if (dryRun) {
    continue;
  }

  if (decision.direction === "board_to_label") {
    const changed = await gh.applyExclusiveStatusLabel(
      repo,
      candidate.issueNumber,
      candidate.labels,
      decision.targetStatusKey,
    );
    if (changed) {
      updatedBoardToLabel += 1;
      if (decision.targetStatusKey === "release") {
        await gh.completeParentProjectIfAllSubIssuesReleased(
          repo,
          candidate.issueNumber,
          config.board,
        );
      }
    }
  } else if (decision.direction === "label_to_board") {
    const { impact, severity } = extractRiskLevelsFromLabels(candidate.labels);
    await gh.syncIssueKanban({
      repo,
      issueNumber: candidate.issueNumber,
      board: config.board,
      statusKey: decision.targetStatusKey,
      impact: impact ?? "",
      severity: severity ?? "",
    });
    updatedLabelToBoard += 1;
  }
}

console.log(
  `[reconcile-kanban] Completed (board->label=${updatedBoardToLabel}, label->board=${updatedLabelToBoard}, dryRun=${dryRun}).`,
);
