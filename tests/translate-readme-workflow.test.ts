import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const WORKFLOW = readFileSync(
  join(
    import.meta.dirname,
    "..",
    ".github",
    "workflows",
    "translate-readme.yml",
  ),
  "utf8",
);

/** 行頭のコメントを除いた本文（コメント内の語に誤反応しないため）。 */
const BODY = WORKFLOW.split("\n")
  .filter((l) => !l.trimStart().startsWith("#"))
  .join("\n");

describe("translate-readme.yml (#416)", () => {
  it("triggers only on push to develop that touches README.md", () => {
    assert.match(
      BODY,
      /on:\s+push:\s+branches: \[develop\]\s+paths:\s+- README\.md\s/,
    );
    assert.doesNotMatch(BODY, /^\s+pull_request/m);
    assert.doesNotMatch(BODY, /workflow_dispatch|schedule:/);
    assert.doesNotMatch(BODY, /branches:.*main/);
    assert.doesNotMatch(BODY, /paths:\s+- README\.md\s+- /);
  });

  it("does not run for github-actions[bot] and serializes runs without cancelling", () => {
    assert.match(BODY, /if: github\.actor != 'github-actions\[bot\]'/);
    assert.match(
      BODY,
      /concurrency:\s+group: translate-readme\s+cancel-in-progress: false/,
    );
  });

  it("requests contents: write and id-token: write only on the job", () => {
    assert.match(BODY, /^permissions:\s+contents: read\s*$/m);
    assert.match(BODY, /permissions:\s+contents: write\s+id-token: write/);
  });

  it("authenticates with Anthropic OIDC only (no API key secret)", () => {
    assert.doesNotMatch(BODY, /ANTHROPIC_API_KEY/);
    assert.doesNotMatch(BODY, /secrets\./);
    for (const k of [
      "ANTHROPIC_FEDERATION_RULE_ID",
      "ANTHROPIC_ORGANIZATION_ID",
      "ANTHROPIC_SERVICE_ACCOUNT_ID",
      "ANTHROPIC_WORKSPACE_ID",
    ])
      assert.match(BODY, new RegExp(`${k}: \\$\\{\\{ vars\\.${k} \\}\\}`));
  });

  it("commits as github-actions[bot] with [skip ci] and keeps the GitHub token away from the agent step", () => {
    assert.match(BODY, /user\.name "github-actions\[bot\]"/);
    assert.match(BODY, /update README\.en\.md from README\.md \[skip ci\]/);
    const translateStep = BODY.slice(
      BODY.indexOf("- name: Translate README.md"),
      BODY.indexOf("- name: Commit and Push README.en.md"),
    );
    assert.ok(translateStep.includes("translate-readme.ts"));
    assert.doesNotMatch(translateStep, /GH_TOKEN|github\.token|GITHUB_TOKEN/);
    assert.match(BODY, /persist-credentials: false/);
    assert.match(BODY, /core\.hooksPath=\/dev\/null/);
  });

  it("pins third-party actions to commit SHAs", () => {
    for (const m of BODY.matchAll(/uses:\s+(\S+)/g))
      assert.match(m[1] ?? "", /@[0-9a-f]{40}$/, m[1]);
  });
});
