#!/usr/bin/env node
import { execSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { evaluateGuardrails } from "./lib.mjs";

const baseRef = process.env.GUARDRAIL_BASE_REF || "origin/main";
const headRef = process.env.GUARDRAIL_HEAD_REF || "HEAD";
const configPath = process.env.GUARDRAIL_CONFIG_PATH || ".github/ai-loop.config.json";
const outputJsonPath = process.env.GUARDRAIL_REPORT_PATH || "/tmp/guardrail-report.json";

let repoConfig = {};
if (existsSync(configPath)) {
  repoConfig = JSON.parse(readFileSync(configPath, "utf8"));
} else {
  console.log(
    `[guardrail-check] Config not found at "${configPath}"; using default guardrails.`,
  );
}

const numstatOutput = execSync(`git diff --numstat ${baseRef}...${headRef}`, {
  encoding: "utf8",
});
const rawDiffOutput = execSync(`git diff ${baseRef}...${headRef}`, {
  encoding: "utf8",
  maxBuffer: 20 * 1024 * 1024,
});

const result = evaluateGuardrails({
  numstatOutput,
  rawDiffOutput,
  config: repoConfig,
});

writeFileSync(outputJsonPath, JSON.stringify(result, null, 2), "utf8");
console.log("[guardrail-check] Evaluation result:", JSON.stringify(result, null, 2));

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    [
      `passed=${result.passed}`,
      `changed_files_count=${result.changedFilesCount}`,
      `total_lines_changed=${result.totalLinesChanged}`,
      `report_path=${outputJsonPath}`,
    ].join("\n") + "\n",
  );
}
