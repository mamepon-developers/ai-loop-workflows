import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateDiscoveryQuota,
  evaluateImplementationEligibility,
  evaluateReleasePromotion,
  evaluateReviewGateVerdict,
  extractLinkedIssueNumber,
  hasSpecMarker,
} from "../src/policies/risk-policy.ts";

describe("risk-policy state machine rules", () => {
  it("detects spec marker and extracts linked issue numbers", () => {
    assert.equal(hasSpecMarker("<!-- ai-spec-generated -->\n## Spec"), true);
    assert.equal(hasSpecMarker("Plain user body"), false);
    assert.equal(extractLinkedIssueNumber("Summary\nCloses #42\nDone"), 42);
    assert.equal(extractLinkedIssueNumber("fixes #7"), 7);
    assert.equal(extractLinkedIssueNumber("No linked issue"), null);
  });

  it("Gate 1: allows implementation only when both impact:low and severity:low exist", () => {
    assert.equal(
      evaluateImplementationEligibility([
        "status:inprogress",
        "impact:low",
        "severity:low",
      ]).eligible,
      true,
    );
    assert.equal(
      evaluateImplementationEligibility(["impact:low", "severity:medium"])
        .eligible,
      false,
    );
    assert.equal(evaluateImplementationEligibility([]).eligible, false);
  });

  it("Gate 2: marks eligible only when hard guardrails pass AND AI judges Low/Low + spec_aligned", () => {
    const ok = evaluateReviewGateVerdict({
      guardrailResult: { passed: true },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
    });
    assert.equal(ok.eligible, true);

    const blockedByHard = evaluateReviewGateVerdict({
      guardrailResult: { passed: false },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
    });
    assert.equal(blockedByHard.eligible, false);

    const blockedByAi = evaluateReviewGateVerdict({
      guardrailResult: { passed: true },
      aiJudgeResult: { impact: "High", severity: "Low", spec_aligned: true },
    });
    assert.equal(blockedByAi.eligible, false);
    assert.equal(blockedByAi.impact, "High");
  });

  it("Gate 3: promotes approved PR only if OPEN and auto-release:eligible without blocked", () => {
    assert.equal(
      evaluateReleasePromotion({
        prState: "OPEN",
        labelNames: ["auto-release:eligible"],
      }).shouldPromote,
      true,
    );
    assert.equal(
      evaluateReleasePromotion({
        prState: "OPEN",
        labelNames: ["auto-release:eligible", "auto-release:blocked"],
      }).shouldPromote,
      false,
    );
    assert.equal(
      evaluateReleasePromotion({
        prState: "MERGED",
        labelNames: ["auto-release:eligible"],
      }).shouldPromote,
      false,
    );
  });

  it("Loop Quota: throttles backlog discovery when maxOpenAiBacklogIssues is reached", () => {
    assert.equal(
      evaluateDiscoveryQuota({
        loopConfig: { enabled: true, maxOpenAiBacklogIssues: 2 },
        openAiBacklogCount: 1,
      }).shouldDiscover,
      true,
    );
    assert.equal(
      evaluateDiscoveryQuota({
        loopConfig: { enabled: true, maxOpenAiBacklogIssues: 2 },
        openAiBacklogCount: 2,
      }).shouldDiscover,
      false,
    );
    assert.equal(
      evaluateDiscoveryQuota({
        loopConfig: { enabled: false, maxOpenAiBacklogIssues: 5 },
        openAiBacklogCount: 0,
      }).shouldDiscover,
      false,
    );
  });
});
