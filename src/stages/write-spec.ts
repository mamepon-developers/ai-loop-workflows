#!/usr/bin/env node
import { runClaudeJson } from "../core/claude-runner.ts";
import { loadRepoConfig } from "../core/config-loader.ts";
import { createGitHubClient } from "../core/github-client.ts";
import { ensureClaudeCliInstalled } from "../core/shell-runner.ts";
import {
  renderMarkdownTemplate,
  renderPrompt,
} from "../core/template-engine.ts";
import {
  hasSpecMarker,
  normalizeRiskLevel,
} from "../policies/risk-policy.ts";
import type { SpecWriterOutput } from "../types/domain.ts";

const repo = process.env.GITHUB_REPOSITORY ?? "";
const issueNumber = Number(process.env.STAGE_ISSUE_NUMBER);
const projectNumber = process.env.STAGE_PROJECT_NUMBER || "";
const configPath =
  process.env.STAGE_CONFIG_PATH || ".github/ai-loop.config.json";

const gh = createGitHubClient(process.env.PROJECT_PAT);
const config = loadRepoConfig(configPath);

const issue = await gh.getIssue(repo, issueNumber);

if (hasSpecMarker(issue.body)) {
  console.log(
    `[write-spec] Spec already generated for Issue #${issueNumber}. Skipping.`,
  );
  process.exit(0);
}

await gh.syncIssueKanban({
  repo,
  issueNumber,
  projectOwner: config.projectOwner,
  projectNumber,
  status: "Backlog",
});

ensureClaudeCliInstalled();

const prompt = renderPrompt("spec-writer.md", {
  ISSUE_TITLE: issue.title || "",
  ISSUE_NOTES: (issue.body || "").trim() || "(なし)",
  REPO_CONFIG_JSON: JSON.stringify(config, null, 2),
});

const specResult = runClaudeJson<SpecWriterOutput>({
  prompt,
  allowedTools: "Read,Glob,Grep",
  maxTurns: 15,
});

const impact = normalizeRiskLevel(specResult.impact, "Medium");
const severity = normalizeRiskLevel(specResult.severity, "Medium");
const origNotes = (issue.body || "").trim();

const updatedBody = renderMarkdownTemplate("issue-spec-body.md", {
  AUTHOR_NOTES_BLOCK: origNotes ? `> **作成者初期メモ**: ${origNotes}\n\n` : "",
  IMPACT: impact,
  SEVERITY: severity,
  SPEC_MARKDOWN: specResult.spec_markdown || "",
});

await gh.updateIssue(repo, issueNumber, { body: updatedBody });

await gh.syncIssueKanban({
  repo,
  issueNumber,
  projectOwner: config.projectOwner,
  projectNumber,
  status: "Backlog",
  impact,
  severity,
});

console.log(
  `[write-spec] Updated Issue #${issueNumber} spec (Impact=${impact}, Severity=${severity}).`,
);
