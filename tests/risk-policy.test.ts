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

  it("Real-time Label -> Kanban Sync: always keeps a single status label, switching to whichever was attached later", () => {
    // 1. Backlog was on Issue (id: 10), Ready attached later (id: 20) — even on AI-tagged Issue!
    const aiReadySwitch = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:ready",
      currentLabels: ["AI", "status:backlog", "status:ready", "impact:low", "severity:low"],
      issueEvents: [
        { id: 10, event: "labeled", label: { name: "status:backlog" } },
        { id: 20, event: "labeled", label: { name: "status:ready" } },
      ],
    });
    assert.equal(aiReadySwitch.shouldSync, true);
    assert.equal(aiReadySwitch.statusKey, "ready");

    // 2. If AI Implementer already added status:inprogress (id: 21) after status:ready (id: 20),
    //    the later-attached status:inprogress wins and does NOT regress to ready!
    const implementerAdvanced = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:ready",
      currentLabels: ["AI", "status:ready", "status:inprogress", "impact:low", "severity:low"],
      issueEvents: [
        { id: 20, event: "labeled", label: { name: "status:ready" } },
        { id: 21, event: "labeled", label: { name: "status:inprogress" } },
      ],
    });
    assert.equal(implementerAdvanced.shouldSync, true);
    assert.equal(implementerAdvanced.statusKey, "inprogress");

    // 3. Reverse direction: status:done was attached earlier (id: 30), then status:wait attached later (id: 35)
    //    -> switches to status:wait (later attached always wins regardless of status order!)
    const doneToWait = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:wait",
      currentLabels: ["status:done", "status:wait", "impact:low", "severity:low"],
      issueEvents: [
        { id: 30, event: "labeled", label: { name: "status:done" } },
        { id: 35, event: "labeled", label: { name: "status:wait" } },
      ],
    });
    assert.equal(doneToWait.shouldSync, true);
    assert.equal(doneToWait.statusKey, "wait");

    // 4. Issue closed -> switches to done
    const closed = resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: ["AI", "status:release", "impact:low", "severity:low"],
    });
    assert.equal(closed.shouldSync, true);
    assert.equal(closed.statusKey, "done");

    // 5. Impact downgrade (impact:high at id: 40, impact:low attached later at id: 45) -> switches to Low
    const impactDowngrade = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "impact:low",
      currentLabels: ["status:wait", "impact:high", "impact:low", "severity:low"],
      issueEvents: [
        { id: 40, event: "labeled", label: { name: "impact:high" } },
        { id: 45, event: "labeled", label: { name: "impact:low" } },
      ],
    });
    assert.equal(impactDowngrade.shouldSync, true);
    assert.equal(impactDowngrade.statusKey, "wait");
    assert.equal(impactDowngrade.impact, "Low");
  });
});
