#!/usr/bin/env node
import { createGitHubClient, setActionOutput } from "../../src/core/github-client.mjs";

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
  status: (process.env.SYNC_STATUS || "").trim(),
  impact: (process.env.SYNC_IMPACT || "").trim(),
  severity: (process.env.SYNC_SEVERITY || "").trim(),
});

if (projectItemId) {
  setActionOutput("project_item_id", projectItemId);
}
