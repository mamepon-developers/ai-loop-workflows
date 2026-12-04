#!/usr/bin/env node
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { loadRepoConfig } from "../../src/core/config-loader.ts";
import {
  DEFAULT_CONFIG_PATH,
  DEFAULT_GUARDRAIL_BASE_REF,
  DEFAULT_GUARDRAIL_HEAD_REF,
  DEFAULT_GUARDRAIL_REPORT_PATH,
  SHELL_CAPTURE_MAX_BUFFER_BYTES,
} from "../../src/core/constants.ts";
import { setActionOutput } from "../../src/core/github-client.ts";
import { evaluateDiffGuardrails } from "../../src/policies/diff-guardrail-policy.ts";

const baseRef = process.env.GUARDRAIL_BASE_REF || DEFAULT_GUARDRAIL_BASE_REF;
const headRef = process.env.GUARDRAIL_HEAD_REF || DEFAULT_GUARDRAIL_HEAD_REF;
const configPath = process.env.GUARDRAIL_CONFIG_PATH || DEFAULT_CONFIG_PATH;
const outputJsonPath =
  process.env.GUARDRAIL_REPORT_PATH || DEFAULT_GUARDRAIL_REPORT_PATH;

const config = loadRepoConfig(configPath);
const numstatOutput = execSync(`git diff --numstat ${baseRef}...${headRef}`, {
  encoding: "utf8",
});
const rawDiffOutput = execSync(`git diff ${baseRef}...${headRef}`, {
  encoding: "utf8",
  maxBuffer: SHELL_CAPTURE_MAX_BUFFER_BYTES,
});

const result = evaluateDiffGuardrails({ numstatOutput, rawDiffOutput, config });
writeFileSync(outputJsonPath, JSON.stringify(result, null, 2), "utf8");

setActionOutput("passed", result.passed);
setActionOutput("changed_files_count", result.changedFilesCount);
setActionOutput("total_lines_changed", result.totalLinesChanged);
setActionOutput("report_path", outputJsonPath);
