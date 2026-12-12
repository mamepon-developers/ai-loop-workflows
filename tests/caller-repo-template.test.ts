import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_CONFIG,
  normalizeConfig,
  type PartialAiLoopConfig,
  parseConfigJson,
} from "./helpers/di-policy-adapters.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const CALLER_GITHUB_DIR = join(
  REPO_ROOT,
  "templates",
  "caller-repo",
  ".github",
);

function readRepoFile(...segments: string[]): string {
  return readFileSync(join(...segments), "utf8");
}

describe("templates/caller-repo starter toheros.config.json", () => {
  const raw = readRepoFile(CALLER_GITHUB_DIR, "toheros.config.json");
  it("is valid JSON and contains branches / pullRequest settings", () => {
    const parsed = JSON.parse(raw) as PartialAiLoopConfig;
    assert.ok(parsed.branches, "branches should be present");
    assert.ok(parsed.pullRequest?.issue, "pullRequest.issue should be present");
    assert.ok(
      parsed.pullRequest?.projectIntegration,
      "pullRequest.projectIntegration should be present",
    );
  });

  it("normalizes branches and pullRequest to the built-in defaults", () => {
    const config = normalizeConfig(parseConfigJson(raw, "starter config"));
    assert.deepEqual(config.branches, DEFAULT_CONFIG.branches);
    assert.deepEqual(config.pullRequest, DEFAULT_CONFIG.pullRequest);
  });
});

describe("templates/caller-repo starter review-gate.yml", () => {
  const workflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "review-gate.yml",
  );

  it("triggers on AI-labeled PRs or default ai/issue-* branches", () => {
    const ifLine = workflow
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("if:"));
    assert.equal(
      ifLine,
      "if: contains(github.event.pull_request.labels.*.name, 'AI') || startsWith(github.head_ref, 'ai/issue-')",
    );
  });
});

describe("templates/caller-repo starter spec-writer.yml", () => {
  const workflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "spec-writer.yml",
  );
  const selfWorkflow = readRepoFile(
    REPO_ROOT,
    ".github",
    "workflows",
    "spec-writer.yml",
  );

  it("triggers only on labeled events without opened", () => {
    assert.match(workflow, /types:\s*\[labeled\]/);
    assert.doesNotMatch(workflow, /\bopened\b/);
    assert.match(workflow, /github\.event\.action == 'labeled'/);
    assert.match(
      workflow,
      /!contains\(github\.event\.issue\.body \|\| '', '<!-- ai-spec-generated -->'\)/,
    );
    assert.match(workflow, /github\.event\.label\.name == 'AI'/);
  });

  it("self-hosted .github/workflows/spec-writer.yml omits opened and matches starter trigger", () => {
    assert.match(selfWorkflow, /types:\s*\[labeled\]/);
    assert.doesNotMatch(selfWorkflow, /\bopened\b/);
    assert.equal(selfWorkflow, workflow);
  });
});

describe("branch naming / PR template documentation", () => {
  it("README documents branches / pullRequest keys, placeholders and feature/ example", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      "`branches.projectBase`",
      "`branches.issue`",
      "`branches.childIssue`",
      "`pullRequest.issue.titleTemplate`",
      "`pullRequest.projectIntegration.bodyTemplatePath`",
      "{{ISSUE_NUMBER}}",
      "{{ISSUE_TITLE}}",
      "{{HEAD_BRANCH}}",
      "{{BASE_BRANCH}}",
      "{{PROJECT_OVERVIEW}}",
      "{{SUB_ISSUE_LIST}}",
      "{{BASE_BRANCH_NOTE}}",
      "feature/base-issue-{{ISSUE_NUMBER}}",
      "feature/issue-{{ISSUE_NUMBER}}",
      "contains(github.event.pull_request.labels.*.name, 'AI')",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
  });

  it("README documents Projects v2 built-in workflows to turn ON and OFF", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      "`Auto-add to project`",
      "`Item added to project`（Status: Backlog）",
      "`Item closed`",
      "`Pull request merged`",
      "`Code review approved`",
      "`Code changes requested`",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
    assert.match(readme, /\| `Item closed` \| \*\*OFF\*\* \|/);
    assert.match(readme, /Projects v2 標準の Workflows[^\n]*\*\*OFF\*\*/);
    assert.match(readme, /`Release`[^\n]*`Wait`[^\n]*上書き/);
  });

  it("README defines the 3-tier workflow responsibility classification", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const heading of [
      "GitHub Projects v2（カンバン）標準 Workflows でやるべき機能",
      "GitHub Actions の決定論的コードでやるべき機能（Claude は使わない）",
      "Claude（LLM）に実現させるべき機能",
    ]) {
      assert.ok(readme.includes(heading), `README should define ${heading}`);
    }
  });

  it("README documents scriptable vs non-scriptable Projects v2 settings and API limits", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      "--check-workflows",
      "ProjectV2Workflow",
      "`Pull request linked to issue`",
      "`Auto-close issue`",
      "`Item reopened`",
      "`Auto-add sub-issues to project`",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
  });

  it("starter CLAUDE.md describes branch names via branches.* settings", () => {
    const claudeMd = readRepoFile(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "CLAUDE.md",
    );
    assert.match(claudeMd, /branches\.\*/);
    assert.match(claudeMd, /branches\.projectBase/);
    assert.match(claudeMd, /統合 PR は人間がレビューしてマージします/);
  });

  it("project-decomposer prompt keeps the default branch and mentions branches.projectBase", () => {
    const prompt = readRepoFile(REPO_ROOT, "prompts", "project-decomposer.md");
    assert.ok(prompt.includes("ai/project-<親Issue番号>"));
    assert.ok(prompt.includes("branches.projectBase"));
  });

  it("provides task-spec.en.md in caller-repo ISSUE_TEMPLATE with matching front matter and 5 sections, and documents i18n in README & starter CLAUDE.md (#315)", () => {
    const enTemplate = readRepoFile(
      CALLER_GITHUB_DIR,
      "ISSUE_TEMPLATE",
      "task-spec.en.md",
    );
    assert.match(enTemplate, /^---\n[\s\S]*?\n---/);
    for (const fmKey of [
      "name:",
      "about:",
      "title:",
      "labels:",
      "assignees:",
    ]) {
      assert.ok(enTemplate.includes(fmKey), `missing front matter ${fmKey}`);
    }
    assert.ok(enTemplate.includes("<!-- ai-spec-generated -->"));
    assert.match(enTemplate, /^## 1\.\s+Overview/m);
    assert.match(enTemplate, /^## 2\.\s+Investigation/m);
    assert.match(enTemplate, /^## 3\.\s+Acceptance Criteria/m);
    assert.match(enTemplate, /^## 4\.\s+Test Plan/m);
    assert.match(enTemplate, /^## 5\.\s+Initial Risk Rationale/m);
    assert.match(enTemplate, /^- \[ \] /m);

    const starterClaude = readRepoFile(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "CLAUDE.md",
    );
    assert.ok(starterClaude.includes("Claude の出力言語"));
    assert.ok(starterClaude.includes("language"));

    const readme = readRepoFile(REPO_ROOT, "README.md");
    assert.ok(readme.includes("templates/github/en/**"));
    assert.ok(
      readme.includes(
        "templates/caller-repo/.github/ISSUE_TEMPLATE/task-spec.en.md",
      ),
    );
    assert.ok(readme.includes("bodyTemplatePath"));
  });
});

describe("repository slug consistency (mamepon-developers/toheros)", () => {
  const legacyRepoName = ["ai", "loop", "workflows"].join("-");

  it("points all 9 starter and self-hosted caller workflows to mamepon-developers/toheros in sync", () => {
    const callerWorkflowsDir = join(CALLER_GITHUB_DIR, "workflows");
    const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
    const callerFiles = readdirSync(callerWorkflowsDir)
      .filter((f) => f.endsWith(".yml"))
      .sort();
    assert.equal(callerFiles.length, 9);

    for (const file of callerFiles) {
      const starterContent = readFileSync(
        join(callerWorkflowsDir, file),
        "utf8",
      );
      const selfContent = readFileSync(join(selfWorkflowsDir, file), "utf8");
      assert.equal(
        selfContent,
        starterContent,
        `self-hosted ${file} should match starter template`,
      );
      const usesRef = starterContent.match(
        /uses:\s+mamepon-developers\/toheros\/\.github\/workflows\/reusable-[a-z0-9-]+\.yml@(\S+)/,
      )?.[1];
      assert.ok(
        usesRef,
        `${file} should call mamepon-developers/toheros reusable workflow`,
      );
      // セキュリティ: 可変ブランチではなくリリースタグ（vX.Y.Z）またはコミット SHA で固定する
      assert.match(
        usesRef,
        /^(?:v\d+\.\d+\.\d+|[0-9a-f]{40})$/,
        `${file} must pin the reusable workflow to a release tag or commit SHA (got ${usesRef})`,
      );
      assert.equal(
        starterContent.match(/orchestrator-ref:\s+"([^"]+)"/)?.[1],
        usesRef,
        `${file} orchestrator-ref must match the pinned reusable workflow ref`,
      );
      assert.match(
        starterContent,
        /orchestrator-repo:\s+\$\{\{ needs\.resolve-config\.outputs\.orchestrator-repo \}\}/,
        `${file} should read orchestrator-repo from the config via resolve-config`,
      );
      assert.match(starterContent, /needs:\s+resolve-config/);
      assert.ok(!starterContent.includes("vars.ORCHESTRATOR_REPO"));
      assert.equal(
        JSON.parse(
          readFileSync(
            join(REPO_ROOT, ".github", "toheros.config.json"),
            "utf8",
          ),
        ).orchestratorRepo,
        "mamepon-developers/toheros",
      );
      // テンプレートは仮値（導入時に書き換える。README に手順あり）
      assert.equal(
        JSON.parse(
          readFileSync(join(CALLER_GITHUB_DIR, "toheros.config.json"), "utf8"),
        ).orchestratorRepo,
        "<orchestrator-owner>/toheros",
      );
      assert.equal(
        starterContent.includes(legacyRepoName),
        false,
        `${file} must not reference legacy repository name`,
      );
    }
  });

  it("defaults orchestrator-repo to mamepon-developers/toheros across all 9 reusable-*.yml workflows", () => {
    const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(selfWorkflowsDir)
      .filter((f) => f.startsWith("reusable-") && f.endsWith(".yml"))
      .sort();
    assert.equal(reusableFiles.length, 9);

    for (const file of reusableFiles) {
      const content = readFileSync(join(selfWorkflowsDir, file), "utf8");
      assert.match(
        content,
        /default:\s+"mamepon-developers\/toheros"/,
        `${file} should default orchestrator-repo to mamepon-developers/toheros`,
      );
      assert.equal(
        content.includes(legacyRepoName),
        false,
        `${file} must not reference legacy repository name`,
      );
    }
  });
});

describe("kanban-sync concurrency (#423)", () => {
  const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
  const callerWorkflow = readRepoFile(selfWorkflowsDir, "kanban-sync.yml");
  const starterWorkflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "kanban-sync.yml",
  );
  const reusableWorkflow = readRepoFile(
    selfWorkflowsDir,
    "reusable-kanban-sync.yml",
  );
  const activeLines = (yml: string): string[] =>
    yml
      .split("\n")
      .map((l) => l.replace(/\r$/, ""))
      .filter((l) => !/^\s*#/.test(l));

  it("keeps the self-hosted and starter kanban-sync.yml identical", () => {
    assert.equal(callerWorkflow, starterWorkflow);
  });

  it("does not declare concurrency in the caller kanban-sync.yml so skipped non-target label runs cannot cancel an in-flight sync", () => {
    for (const yml of [callerWorkflow, starterWorkflow]) {
      const lines = activeLines(yml);
      assert.equal(
        lines.some((l) => /^\s*concurrency:/.test(l)),
        false,
        "caller workflow must not declare workflow- or job-level concurrency",
      );
      assert.equal(
        lines.some((l) => /cancel-in-progress:/.test(l)),
        false,
      );
    }
  });

  it("still filters the caller job to status:/impact:/severity: labels and closed events", () => {
    for (const label of ["status:", "impact:", "severity:"])
      assert.ok(
        callerWorkflow.includes(
          `startsWith(github.event.label.name, '${label}')`,
        ),
        `caller job if: should include ${label}`,
      );
    assert.ok(callerWorkflow.includes("github.event.action == 'closed'"));
  });

  it("collapses consecutive target-label syncs per Issue via job-level concurrency in reusable-kanban-sync.yml", () => {
    const lines = activeLines(reusableWorkflow);
    const jobsIdx = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    assert.ok(jobsIdx >= 0, "jobs: section exists");
    assert.equal(
      lines.slice(0, jobsIdx).some((l) => /^concurrency:/.test(l)),
      false,
      "reusable workflow must not declare workflow-level concurrency",
    );
    const jobLines = lines.slice(jobsIdx);
    const syncIdx = jobLines.findIndex((l) => /^ {2}sync-kanban:\s*$/.test(l));
    assert.ok(syncIdx >= 0, "sync-kanban job exists");
    const stepsIdx = jobLines.findIndex(
      (l, i) => i > syncIdx && /^ {4}steps:\s*$/.test(l),
    );
    const jobHeader = jobLines.slice(syncIdx, stepsIdx).join("\n");
    assert.match(
      jobHeader,
      /^ {4}concurrency:\n {6}group: kanban-sync-\$\{\{ github\.repository \}\}-issue-\$\{\{ inputs\.issue-number \}\}\n {6}cancel-in-progress: true$/m,
    );
  });
});

describe("starter workflows security posture (#444)", () => {
  const dir = join(CALLER_GITHUB_DIR, "workflows");
  const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));

  it("covers all 9 starter workflows", () => {
    assert.equal(files.length, 9);
  });

  for (const f of files) {
    const text = readRepoFile(dir, f);
    it(`${f}: does not use privileged triggers (pull_request_target / issue_comment / workflow_run)`, () => {
      assert.doesNotMatch(
        text,
        /^\s*(pull_request_target|issue_comment|workflow_run)\s*:/m,
      );
    });
    it(`${f}: declares least-privilege top-level permissions (no write except id-token)`, () => {
      const m = /^permissions:\n((?: {2}.+\n)+)/m.exec(text);
      assert.ok(m, "top-level permissions block is required");
      const writes = m[1]
        .split("\n")
        .filter((l) => /:\s*write\s*$/.test(l))
        .map((l) => l.trim());
      assert.ok(
        writes.every((l) => l === "id-token: write"),
        `unexpected write permissions: ${writes.join(", ")}`,
      );
      assert.match(m[1], /contents:\s*read/);
    });
    it(`${f}: never interpolates \${{ }} expressions inside run: scripts`, () => {
      const lines = text.split("\n");
      lines.forEach((line, i) => {
        if (/^\s*run:/.test(line))
          assert.doesNotMatch(
            `${line}\n${lines.slice(i + 1, i + 6).join("\n")}`,
            /\$\{\{\s*github\.event\./,
          );
      });
    });
  }

  it("README が toheros.config.json・旧名フォールバック・private 運用の置換手順を記載している", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      ".github/toheros.config.json",
      "旧名 `.github/toheros.config.json` も後方互換で読み込まれます",
      "で変数化できません",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
  });

  it("README が v2 の SHA 固定・自動更新・Prepare 専用 OIDC を案内し、廃止語を含まない", () => {
    for (const name of ["README.md", "README.en.md"]) {
      const readme = readRepoFile(REPO_ROOT, name);
      assert.ok(readme.includes("@<40"), name);
      assert.ok(readme.includes("# vX.Y.Z"), name);
      assert.ok(readme.includes("Renovate"), name);
      assert.ok(readme.includes("Dependabot"), name);
      assert.ok(readme.includes("toheros-engine-ref"), name);
      for (const removed of [
        "orchestrator-ref",
        "orchestrator-repo",
        "orchestratorRepo",
        "resolve-config",
      ]) {
        assert.ok(
          !readme.includes(removed),
          `${name} must not mention ${removed}`,
        );
      }
    }
  });

  it("導入先 CLAUDE.md が toheros.config.json と private 運用の置換手順を記載している", () => {
    const doc = readRepoFile(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "CLAUDE.md",
    );
    assert.ok(doc.includes(".github/toheros.config.json"));
    assert.ok(!doc.includes("toheros.config.json の"));
    assert.ok(doc.includes("`uses:`"));
    assert.ok(doc.includes("toheros-engine-ref"));
    assert.ok(doc.includes("Renovate"));
    assert.ok(doc.includes("Dependabot"));
    assert.ok(doc.includes("# vX.Y.Z"));
    for (const removed of [
      "orchestrator-ref",
      "orchestrator-repo",
      "orchestratorRepo",
      "resolve-config",
    ]) {
      assert.ok(
        !doc.includes(removed),
        `CLAUDE.md must not mention ${removed}`,
      );
    }
  });
});
