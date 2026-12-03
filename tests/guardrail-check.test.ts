import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { evaluateDiffGuardrails } from "../src/policies/diff-guardrail-policy.ts";
import type { PartialAiLoopConfig } from "../src/types/domain.ts";

const magigyaguchanConfig = JSON.parse(
  readFileSync(
    new URL(
      "../examples/magigyaguchan/.github/ai-loop.config.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as PartialAiLoopConfig;

describe("evaluateDiffGuardrails (magigyaguchan rules)", () => {
  it("passes small low-risk changes in utility-service with added tests", () => {
    const numstatOutput = [
      "12\t3\tapps/services/utility-service/src/logic/WaiwaiLogic.ts",
      "20\t0\tapps/services/utility-service/tests/WaiwaiLogic.test.ts",
    ].join("\n");

    const rawDiffOutput = `diff --git a/apps/services/utility-service/tests/WaiwaiLogic.test.ts b/apps/services/utility-service/tests/WaiwaiLogic.test.ts
--- a/apps/services/utility-service/tests/WaiwaiLogic.test.ts
+++ b/apps/services/utility-service/tests/WaiwaiLogic.test.ts
@@ -10,3 +10,8 @@
+  it("returns enriched greeting payload", () => {
+    expect(true).toBe(true);
+  });
`;

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput,
      config: magigyaguchanConfig,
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
      config: magigyaguchanConfig,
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
      config: magigyaguchanConfig,
    });

    assert.equal(res.passed, false);
    assert.equal(res.violations.length, 2);
  });

  it("allows editing i18n messages in packages/contracts/messages (non-proto)", () => {
    const numstatOutput = "4\t4\tpackages/contracts/messages/index.ts\n";
    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: magigyaguchanConfig,
    });

    assert.equal(res.passed, true);
  });

  it("blocks diffs exceeding maxChangedLines (120) or maxChangedFiles (5)", () => {
    const numstatOutput = [
      "30\t10\tapps/services/proxy-service/src/a.ts",
      "30\t10\tapps/services/proxy-service/src/b.ts",
      "30\t10\tapps/services/proxy-service/src/c.ts",
      "10\t0\tapps/services/proxy-service/src/d.ts",
      "10\t0\tapps/services/proxy-service/src/e.ts",
      "10\t0\tapps/services/proxy-service/src/f.ts",
    ].join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: magigyaguchanConfig,
    });

    assert.equal(res.passed, false);
    assert.ok(res.violations.some((v) => v.includes("maxChangedFiles")));
    assert.ok(res.violations.some((v) => v.includes("maxChangedLines")));
  });

  it("blocks deletion of existing test cases in *.test.ts", () => {
    const numstatOutput =
      "1\t6\tapps/services/utility-service/tests/WaiwaiLogic.test.ts\n";
    const rawDiffOutput = `diff --git a/apps/services/utility-service/tests/WaiwaiLogic.test.ts b/apps/services/utility-service/tests/WaiwaiLogic.test.ts
--- a/apps/services/utility-service/tests/WaiwaiLogic.test.ts
+++ b/apps/services/utility-service/tests/WaiwaiLogic.test.ts
@@ -10,6 +10,1 @@
-  it("validates strict error handling", () => {
-    expect(fn()).toThrow();
-  });
`;

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput,
      config: magigyaguchanConfig,
    });

    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) => v.includes("Existing test cases removed")),
    );
  });
});
