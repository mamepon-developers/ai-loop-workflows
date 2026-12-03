import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateDiscoveryQuota,
  evaluateImplementationEligibility,
  evaluateReleasePromotion,
  evaluateReviewGateVerdict,
  evaluateSpecInitialStatus,
  extractLinkedIssueNumber,
  hasSpecMarker,
} from "../src/policies/risk-policy.ts";

describe("risk-policy state machine rules (Ready -> Release + Wait escalation)", () => {
  it("detects spec marker and extracts linked issue numbers (Refs/Closes/Fixes)", () => {
    assert.equal(hasSpecMarker("<!-- ai-spec-generated -->\n## Spec"), true);
    assert.equal(hasSpecMarker("Plain user body"), false);
    assert.equal(extractLinkedIssueNumber("Summary\nRefs #42\nDone"), 42);
    assert.equal(extractLinkedIssueNumber("Closes #19"), 19);
    assert.equal(extractLinkedIssueNumber("fixes #7"), 7);
    assert.equal(extractLinkedIssueNumber("No linked issue"), null);
  });

  it("Spec stage: stays in backlog normally or escalates to wait when human decision is needed", () => {
    assert.equal(
      evaluateSpecInitialStatus({ needs_human_decision: false }),
      "backlog",
    );
    assert.equal(
      evaluateSpecInitialStatus({ needs_human_decision: true }),
      "wait",
    );
  });

  it("Gate 1 (Ready): allows InProgress only for low/low, otherwise escalates to wait", () => {
    const ok = evaluateImplementationEligibility([
      "status:ready",
      "impact:low",
      "severity:low",
    ]);
    assert.equal(ok.eligible, true);

    const rejected = evaluateImplementationEligibility([
      "status:ready",
      "impact:low",
      "severity:medium",
    ]);
    assert.equal(rejected.eligible, false);
    assert.equal(rejected.nextStatusOnReject, "wait");
  });

  it("Gate 2 (InReview): keeps inreview when eligible, or escalates to wait on violation/escalation", () => {
    const ok = evaluateReviewGateVerdict({
      guardrailResult: { passed: true },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
    });
    assert.equal(ok.eligible, true);
    assert.equal(ok.nextIssueStatusKey, "inreview");

    const blockedByHard = evaluateReviewGateVerdict({
      guardrailResult: { passed: false },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
    });
    assert.equal(blockedByHard.eligible, false);
    assert.equal(blockedByHard.nextIssueStatusKey, "wait");

    const blockedByAi = evaluateReviewGateVerdict({
      guardrailResult: { passed: true },
      aiJudgeResult: { impact: "High", severity: "Low", spec_aligned: true },
    });
    assert.equal(blockedByAi.eligible, false);
    assert.equal(blockedByAi.nextIssueStatusKey, "wait");
    assert.equal(blockedByAi.impact, "High");
  });

  it("Gate 3 (Approve -> Release): promotes eligible PR to Release, or escalates blocked PR to wait", () => {
    const promoted = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: ["auto-release:eligible"],
    });
    assert.equal(promoted.shouldPromote, true);
    assert.equal(promoted.escalateToWait, false);

    const blocked = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: ["auto-release:eligible", "auto-release:blocked"],
    });
    assert.equal(blocked.shouldPromote, false);
    assert.equal(blocked.escalateToWait, true);

    const closed = evaluateReleasePromotion({
      prState: "MERGED",
      labelNames: ["auto-release:eligible"],
    });
    assert.equal(closed.shouldPromote, false);
    assert.equal(closed.escalateToWait, false);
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
  });
});
