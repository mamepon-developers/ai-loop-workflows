import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateDiscoveryQuota,
  evaluateImplementationEligibility,
  evaluateReleasePromotion,
  evaluateReviewGateVerdict,
  evaluateSpecInitialStatus,
  extractLinkedIssueNumber,
  hasAiLabel,
  hasSpecMarker,
  isAiAllowedRiskMatrix,
  resolveKanbanSyncIntent,
} from "../src/policies/risk-policy.ts";
import type { RiskLevel } from "../src/types/domain.ts";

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

  it("Gate 1 (Ready): enforces AI label + exact 9-cell Impact x Severity matrix", () => {
    assert.equal(hasAiLabel(["AI", "status:ready"], "AI"), true);
    assert.equal(hasAiLabel(["ai", "status:ready"], "AI"), true);
    assert.equal(hasAiLabel(["status:ready"], "AI"), false);

    const humanOwned = evaluateImplementationEligibility([
      "status:ready",
      "impact:low",
      "severity:low",
    ]);
    assert.equal(humanOwned.eligible, false);
    assert.equal(humanOwned.skipWithoutEscalation, true);
    assert.equal(humanOwned.nextStatusOnReject, null);

    const matrixCases: Array<[RiskLevel, RiskLevel, boolean]> = [
      ["Low", "Low", true],
      ["Low", "Medium", true],
      ["Medium", "Low", true],
      ["Medium", "Medium", false],
      ["High", "Medium", false],
      ["Medium", "High", false],
      ["High", "High", false],
      ["Low", "High", false],
      ["High", "Low", false],
    ];

    for (const [impact, severity, expectedAi] of matrixCases) {
      assert.equal(
        isAiAllowedRiskMatrix(impact, severity),
        expectedAi,
        `isAiAllowedRiskMatrix(${impact}, ${severity}) should be ${expectedAi}`,
      );

      const res = evaluateImplementationEligibility([
        "AI",
        "status:ready",
        `impact:${impact.toLowerCase()}`,
        `severity:${severity.toLowerCase()}`,
      ]);
      assert.equal(
        res.eligible,
        expectedAi,
        `Gate 1 (${impact} x ${severity}) eligible should be ${expectedAi}`,
      );
      assert.equal(res.skipWithoutEscalation, false);
      assert.equal(res.nextStatusOnReject, expectedAi ? null : "wait");
    }
  });

  it("Gate 2 (InReview): allows Low/Low, Low/Medium, Medium/Low and escalates the other 6 combinations or hard violations to wait", () => {
    for (const [impact, severity] of [
      ["Low", "Low"],
      ["Low", "Medium"],
      ["Medium", "Low"],
    ] as const) {
      const ok = evaluateReviewGateVerdict({
        guardrailResult: { passed: true },
        aiJudgeResult: { impact, severity, spec_aligned: true },
      });
      assert.equal(ok.eligible, true);
      assert.equal(ok.nextIssueStatusKey, "inreview");
    }

    for (const [impact, severity] of [
      ["Medium", "Medium"],
      ["High", "Medium"],
      ["Medium", "High"],
      ["High", "High"],
      ["Low", "High"],
      ["High", "Low"],
    ] as const) {
      const escalated = evaluateReviewGateVerdict({
        guardrailResult: { passed: true },
        aiJudgeResult: { impact, severity, spec_aligned: true },
      });
      assert.equal(escalated.eligible, false);
      assert.equal(escalated.nextIssueStatusKey, "wait");
    }

    const blockedByHard = evaluateReviewGateVerdict({
      guardrailResult: { passed: false },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
    });
    assert.equal(blockedByHard.eligible, false);
    assert.equal(blockedByHard.nextIssueStatusKey, "wait");
  });

  it("Gate 3 (Approve -> Release): skips non-AI PRs, promotes AI + eligible PR to Release, or escalates blocked AI PR to wait", () => {
    const humanPr = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: [],
      linkedIssueLabels: ["status:inreview"],
    });
    assert.equal(humanPr.shouldPromote, false);
    assert.equal(humanPr.escalateToWait, false);

    const promoted = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: ["AI", "auto-release:eligible"],
    });
    assert.equal(promoted.shouldPromote, true);
    assert.equal(promoted.escalateToWait, false);

    const blocked = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: ["auto-release:eligible", "auto-release:blocked"],
      linkedIssueLabels: ["AI"],
    });
    assert.equal(blocked.shouldPromote, false);
    assert.equal(blocked.escalateToWait, true);

    const closed = evaluateReleasePromotion({
      prState: "MERGED",
      labelNames: ["AI", "auto-release:eligible"],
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

  it("Real-time Label -> Kanban Sync: resolves status/impact/severity/closed events and avoids AI Ready race", () => {
    // Human-owned Issue labeled status:ready -> syncs Ready immediately
    const humanReady = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:ready",
      currentLabels: ["status:backlog", "status:ready", "impact:low", "severity:medium"],
    });
    assert.equal(humanReady.shouldSync, true);
    assert.equal(humanReady.statusKey, "ready");
    assert.equal(humanReady.impact, "Low");
    assert.equal(humanReady.severity, "Medium");

    // AI-tagged Issue labeled status:ready -> skipped (implementer owns transition)
    const aiReady = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:ready",
      currentLabels: ["AI", "status:ready", "impact:low", "severity:low"],
    });
    assert.equal(aiReady.shouldSync, false);

    // Issue closed -> moves to done
    const closed = resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: ["AI", "status:release", "impact:low", "severity:low"],
    });
    assert.equal(closed.shouldSync, true);
    assert.equal(closed.statusKey, "done");

    // Impact downgrade (impact:high still on issue, user adds impact:low) -> picks trigger label Low
    const impactDowngrade = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "impact:low",
      currentLabels: ["status:wait", "impact:high", "impact:low", "severity:low"],
    });
    assert.equal(impactDowngrade.shouldSync, true);
    assert.equal(impactDowngrade.statusKey, "wait");
    assert.equal(impactDowngrade.impact, "Low");

    // Superseded label (already removed before handler ran) -> skipped
    const superseded = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:ready",
      currentLabels: ["status:inprogress"],
    });
    assert.equal(superseded.shouldSync, false);
  });
});
