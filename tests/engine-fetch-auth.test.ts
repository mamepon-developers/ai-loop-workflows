import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const WORKFLOWS_DIR = join(import.meta.dirname, "..", ".github", "workflows");

const workflowFiles = readdirSync(WORKFLOWS_DIR)
  .filter((name) => /^reusable-.*\.yml$/.test(name))
  .sort();

/** YAML パーサー依存を追加しないため、`- name:` 単位でステップ本文を分割する。 */
function splitSteps(source: string): string[] {
  return source
    .split(/^(?=\s*- name: )/m)
    .filter((chunk) => /^\s*- name: /.test(chunk));
}

function stepsByName(source: string, name: string): string[] {
  return splitSteps(source).filter((step) =>
    new RegExp(`^\\s*- name: ${name}\\b`).test(step),
  );
}

describe("reusable workflow のエンジン取得認証", () => {
  it("reusable-*.yml が 9 本存在する", () => {
    assert.equal(workflowFiles.length, 9, workflowFiles.join(", "));
  });

  for (const file of workflowFiles) {
    describe(file, () => {
      const source = readFileSync(join(WORKFLOWS_DIR, file), "utf8");
      const tokenSteps = stepsByName(
        source,
        "Generate Engine GitHub App Installation Token",
      );
      const checkoutSteps = stepsByName(
        source,
        "Checkout AI Loop Engine Modules",
      );

      it("エンジン用トークン発行ステップが存在する", () => {
        assert.ok(tokenSteps.length >= 1);
        for (const step of tokenSteps) {
          assert.match(step, /id: engine-app-token/);
          assert.match(step, /uses: actions\/create-github-app-token@/);
        }
      });

      it("permission-contents: read のみを要求する", () => {
        for (const step of tokenSteps) {
          const perms = step.match(/^\s*permission-[\w-]+:.*$/gm) ?? [];
          assert.deepEqual(
            perms.map((p) => p.trim()),
            ["permission-contents: read"],
          );
        }
      });

      it("repositories が orchestrator-repo 由来である", () => {
        for (const step of tokenSteps) {
          assert.match(
            step,
            /repositories: \$\{\{ steps\.engine-repo\.outputs\.repo \}\}/,
          );
        }
        assert.match(source, /id: engine-repo/);
        if (source.includes("audience=toheros-engine-ref")) {
          assert.match(source, /ACTIONS_ID_TOKEN_REQUEST_URL/);
          assert.match(source, /job_workflow_ref/);
          assert.match(source, /job_workflow_sha/);
        } else {
          assert.match(
            source,
            /ORCHESTRATOR_REPO: \$\{\{ inputs\.orchestrator-repo \}\}/,
          );
        }
      });

      it("owner 一致時のみ発行する条件が付いている", () => {
        for (const step of tokenSteps) {
          const cond = step.match(/^\s*if: (.*)$/m)?.[1] ?? "";
          if (source.includes("audience=toheros-engine-ref")) {
            assert.match(
              source,
              /CALLER_OWNER: \$\{\{ github\.repository_owner \}\}/,
            );
          } else {
            assert.match(
              cond,
              /startsWith\(inputs\.orchestrator-repo, format\('\{0\}\/', github\.repository_owner\)\)/,
            );
          }
          assert.match(cond, /steps\.engine-repo\.outputs\.repo != ''/);
          assert.match(step, /owner: \$\{\{ github\.repository_owner \}\}/);
        }
      });

      it("取得順が App → 匿名 → PROJECT_PAT である", () => {
        assert.equal(checkoutSteps.length, tokenSteps.length);
        for (const step of checkoutSteps) {
          const app = step.indexOf('fetch_engine "$(helper ENGINE_APP_TOKEN)"');
          const anon = step.indexOf('fetch_engine ""');
          const pat = step.indexOf('fetch_engine "$(helper FALLBACK_PAT)"');
          assert.ok(app >= 0 && anon > app && pat > anon);
          assert.match(step, /FALLBACK_PAT: \$\{\{ secrets\.PROJECT_PAT \}\}/);
          assert.match(
            step,
            /ENGINE_APP_TOKEN: \$\{\{ steps\.engine-app-token\.outputs\.token \}\}/,
          );
        }
      });

      it(".git/config にトークンを残さず credential helper を fetch 限りで使う", () => {
        for (const step of checkoutSteps) {
          assert.match(step, /git -C "\$\{DEST\}" -c credential\.helper= /);
          assert.match(step, /-c "credential\.helper=\$1"/);
          assert.doesNotMatch(step, /git (-C \S+ )?config /);
          assert.doesNotMatch(step, /x-access-token:\$\{?[A-Z_]*TOKEN/);
        }
      });
    });
  }
});
