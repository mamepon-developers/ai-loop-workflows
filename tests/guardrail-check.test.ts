import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeConfig } from "../src/core/config-loader.ts";
import { evaluateDiffGuardrails } from "../src/policies/diff-guardrail-policy.ts";
import type { PartialAiLoopConfig } from "../src/types/domain.ts";

const sampleMonorepoConfig: PartialAiLoopConfig = {
  guardrails: {
    maxChangedFiles: 12,
    maxChangedLines: 400,
    protectedGlobs: [
      "packages/contracts/**/*.proto",
      "buf.yaml",
      "apps/migraters/**",
      "infrastructure/database/**",
      "apps/services/auth-service/**",
      "packages/core/**",
      "packages/service-shared/**",
      ".github/**",
      "environment/**",
      "**/Dockerfile",
      "package.json",
      "pnpm-lock.yaml",
    ],
    forbidTestDeletion: true,
  },
};

describe("evaluateDiffGuardrails", () => {
  it("defaults maxChangedFiles to 12, maxChangedLines to 400, maxReviewIterations to 3, and default 3x3 riskMatrix / gates", () => {
    const cfg = normalizeConfig({});
    assert.equal(cfg.guardrails.maxChangedFiles, 12);
    assert.equal(cfg.guardrails.maxChangedLines, 400);
    assert.equal(cfg.guardrails.maxReviewIterations, 3);
    assert.equal(cfg.guardrails.gate1.enabled, true);
    assert.equal(cfg.guardrails.gate1.requireRiskLabels, true);
    assert.equal(cfg.guardrails.gate2.enabled, true);
    assert.equal(cfg.guardrails.gate2.checkRiskMatrix, true);
    assert.equal(cfg.guardrails.gate2.checkSpecAlignment, true);
    assert.deepEqual(cfg.guardrails.riskMatrix, {
      Low: { Low: true, Medium: true, High: false },
      Medium: { Low: true, Medium: false, High: false },
      High: { Low: false, Medium: false, High: false },
    });
  });

  it("allows disabling maxChangedFiles / maxChangedLines limits by setting null or 0", () => {
    const numstatOutput = Array.from(
      { length: 20 },
      (_, idx) => `30\t10\tapps/services/proxy-service/src/f${idx}.ts`,
    ).join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: {
        guardrails: {
          maxChangedFiles: null,
          maxChangedLines: 0,
          protectedGlobs: [],
        },
      },
    });

    assert.equal(res.passed, true);
    assert.equal(res.changedFilesCount, 20);
    assert.equal(res.totalLinesChanged, 800);
    assert.deepEqual(res.violations, []);
  });

  it("passes small low-risk changes in a service with added tests", () => {
    const numstatOutput = [
      "12\t3\tapps/services/utility-service/src/logic/HealthLogic.ts",
      "20\t0\tapps/services/utility-service/tests/HealthLogic.test.ts",
    ].join("\n");

    const rawDiffOutput = `diff --git a/apps/services/utility-service/tests/HealthLogic.test.ts b/apps/services/utility-service/tests/HealthLogic.test.ts
--- a/apps/services/utility-service/tests/HealthLogic.test.ts
+++ b/apps/services/utility-service/tests/HealthLogic.test.ts
@@ -10,3 +10,8 @@
+  it("returns enriched greeting payload", () => {
+    expect(true).toBe(true);
+  });
`;

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput,
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, true);
    assert.equal(res.changedFilesCount, 2);
    assert.equal(res.totalLinesChanged, 35);
    assert.deepEqual(res.violations, []);
  });

  it("blocks modifications to gRPC .proto contracts", () => {
    const numstatOutput = "2\t1\tpackages/contracts/proto/utility.proto\n";
    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) =>
        v.includes("packages/contracts/proto/utility.proto"),
      ),
    );
  });

  it("blocks modifications to auth-service or migrate-runner", () => {
    const numstatOutput = [
      "5\t2\tapps/services/auth-service/src/logic/CheckPermission.ts",
      "4\t0\tapps/migraters/migrate-runner/src/index.ts",
    ].join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.equal(res.violations.length, 2);
  });

  it("allows editing i18n messages in packages/contracts/messages (non-proto)", () => {
    const numstatOutput = "4\t4\tpackages/contracts/messages/index.ts\n";
    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, true);
  });

  it("blocks diffs exceeding maxChangedLines (400) or maxChangedFiles (12)", () => {
    const numstatOutput = Array.from(
      { length: 13 },
      (_, idx) => `30\t5\tapps/services/proxy-service/src/f${idx}.ts`,
    ).join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.equal(res.changedFilesCount, 13);
    assert.equal(res.totalLinesChanged, 455);
    assert.ok(res.violations.some((v) => v.includes("maxChangedFiles")));
    assert.ok(res.violations.some((v) => v.includes("maxChangedLines")));
  });

  it("blocks deletion of existing test cases in *.test.ts", () => {
    const numstatOutput =
      "1\t6\tapps/services/utility-service/tests/HealthLogic.test.ts\n";
    const rawDiffOutput = `diff --git a/apps/services/utility-service/tests/HealthLogic.test.ts b/apps/services/utility-service/tests/HealthLogic.test.ts
--- a/apps/services/utility-service/tests/HealthLogic.test.ts
+++ b/apps/services/utility-service/tests/HealthLogic.test.ts
@@ -10,6 +10,1 @@
-  it("validates strict error handling", () => {
-    expect(fn()).toThrow();
-  });
`;

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput,
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) => v.includes("Existing test cases removed")),
    );
  });
});

describe("evaluateDiffGuardrails gate2.maxChangedLines", () => {
  const numstatOutput = Array.from(
    { length: 9 },
    (_, idx) => `40\t10\tsrc/f${idx}.ts`,
  ).join("\n");

  it("judges changed lines by gate2.maxChangedLines, not gate1", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate1: { maxChangedLines: 100 },
          gate2: { maxChangedLines: 500 },
          protectedGlobs: [],
        },
      },
    });
    assert.equal(res.totalLinesChanged, 450);
    assert.equal(res.passed, true);
    assert.ok(!res.violations.some((v) => v.includes("maxChangedLines")));
  });

  it("reports a gate2.maxChangedLines violation when the diff exceeds gate2", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate2: { maxChangedLines: 400 },
          protectedGlobs: [],
        },
      },
    });
    assert.equal(res.passed, false);
    assert.ok(res.violations.some((v) => v.includes("gate2.maxChangedLines (400)")));
  });
});
