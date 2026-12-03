#!/usr/bin/env node
import {
  createGitHubClient,
  setActionOutput,
} from "../../src/core/github-client.ts";
import type { KanbanStatus, RiskLevel } from "../../src/types/domain.ts";

const token = process.env.SYNC_TOKEN;
const repo = process.env.SYNC_REPO;
const issueNumber = Number(process.env.SYNC_ISSUE_NUMBER);

if (!token || !repo || !issueNumber) {
  console.error("Missing SYNC_TOKEN, SYNC_REPO, or SYNC_ISSUE_NUMBER");
  process.exit(1);
}

const gh = createGitHubClient(token);
const { projectItemId } = await gh.syncIssueKanban({
  repo,
  issueNumber,
  projectOwner: process.env.SYNC_PROJECT_OWNER || "",
  projectNumber: process.env.SYNC_PROJECT_NUMBER || "",
  status: (process.env.SYNC_STATUS || "").trim() as KanbanStatus | "",
  impact: (process.env.SYNC_IMPACT || "").trim() as RiskLevel | "",
  severity: (process.env.SYNC_SEVERITY || "").trim() as RiskLevel | "",
});

if (projectItemId) {
  setActionOutput("project_item_id", projectItemId);
}
