#!/usr/bin/env node
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { loadRepoConfig } from "../../src/core/config-loader.ts";
import { setActionOutput } from "../../src/core/github-client.ts";
import { evaluateDiffGuardrails } from "../../src/policies/diff-guardrail-policy.ts";

const baseRef = process.env.GUARDRAIL_BASE_REF || "origin/develop";
const headRef = process.env.GUARDRAIL_HEAD_REF || "HEAD";
const configPath =
  process.env.GUARDRAIL_CONFIG_PATH || ".github/ai-loop.config.json";
const outputJsonPath =
  process.env.GUARDRAIL_REPORT_PATH || "/tmp/guardrail-report.json";

const config = loadRepoConfig(configPath);
const numstatOutput = execSync(`git diff --numstat ${baseRef}...${headRef}`, {
  encoding: "utf8",
});
const rawDiffOutput = execSync(`git diff ${baseRef}...${headRef}`, {
  encoding: "utf8",
  maxBuffer: 20 * 1024 * 1024,
});

const result = evaluateDiffGuardrails({ numstatOutput, rawDiffOutput, config });
writeFileSync(outputJsonPath, JSON.stringify(result, null, 2), "utf8");

setActionOutput("passed", result.passed);
setActionOutput("changed_files_count", result.changedFilesCount);
setActionOutput("total_lines_changed", result.totalLinesChanged);
setActionOutput("report_path", outputJsonPath);
