#!/usr/bin/env node
import { loadRepoConfig } from "../../src/core/config-loader.ts";
import { DEFAULT_CONFIG_PATH } from "../../src/core/constants.ts";
import {
  createGitHubClient,
  setActionOutput,
} from "../../src/core/github-client.ts";
import type { KanbanStatusKey, RiskLevel } from "../../src/types/domain.ts";

const token = process.env.SYNC_TOKEN;
const repo = process.env.SYNC_REPO;
const issueNumber = Number(process.env.SYNC_ISSUE_NUMBER);
const configPath = process.env.SYNC_CONFIG_PATH || DEFAULT_CONFIG_PATH;

if (!token || !repo || !issueNumber) {
  console.error("Missing SYNC_TOKEN, SYNC_REPO, or SYNC_ISSUE_NUMBER");
  process.exit(1);
}

const config = loadRepoConfig(configPath);
if (process.env.SYNC_PROJECT_OWNER) {
  config.board.owner = process.env.SYNC_PROJECT_OWNER;
}

const gh = createGitHubClient(token);
const { projectItemId } = await gh.syncIssueKanban({
  repo,
  issueNumber,
  board: config.board,
  projectNumberOverride: process.env.SYNC_PROJECT_NUMBER || undefined,
  statusKey: (process.env.SYNC_STATUS || "").trim().toLowerCase() as
    | KanbanStatusKey
    | "",
  impact: (process.env.SYNC_IMPACT || "").trim() as RiskLevel | "",
  severity: (process.env.SYNC_SEVERITY || "").trim() as RiskLevel | "",
});

if (projectItemId) {
  setActionOutput("project_item_id", projectItemId);
}
