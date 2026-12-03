import type {
  AiJudgeOutput,
  DiscoveryQuotaDecision,
  EligibilityDecision,
  GuardrailEvaluationResult,
  LoopConfig,
  ReleasePromotionDecision,
  ReviewGateVerdict,
  RiskLevel,
  SpecWriterOutput,
} from "../types/domain.ts";

export const SPEC_GENERATED_MARKER = "<!-- ai-spec-generated -->";

export function normalizeRiskLevel(
  level: string | undefined | null,
  fallback: RiskLevel = "Medium",
): RiskLevel {
  const val = String(level ?? "").trim().toLowerCase();
  if (val === "low") return "Low";
  if (val === "medium") return "Medium";
  if (val === "high") return "High";
  return fallback;
}

export function hasSpecMarker(issueBody: string | null | undefined): boolean {
  return String(issueBody ?? "").includes(SPEC_GENERATED_MARKER);
}

export function hasAiLabel(
  labelNames: string[] = [],
  aiLabel: string = "AI",
): boolean {
  const target = String(aiLabel || "AI").trim().toLowerCase();
  return labelNames.some((l) => String(l).trim().toLowerCase() === target);
}

export function extractLinkedIssueNumber(
  text: string | null | undefined,
): number | null {
  const match = String(text ?? "").match(
    /\b(?:Closes|Fixes|Resolves|Refs|Issue)\s+#(\d+)\b/i,
  );
  return match ? Number(match[1]) : null;
}

/**
 * Determines whether a newly investigated Issue stays in Backlog (for standard human Ready transition)
 * or escalates to Wait (when requirements are ambiguous/conflicting and require human decision).
 * Note: AI NEVER moves Backlog -> Ready automatically.
 */
export function evaluateSpecInitialStatus(
  specResult: SpecWriterOutput,
): "backlog" | "wait" {
  if (specResult.needs_human_decision === true) {
    return "wait";
  }
  return "backlog";
}

/**
 * Gate 1 (Ready -> InProgress | Wait | Skip):
 * - First checks that the Issue carries the `AI` tag (`aiLabel`). Without `AI`, AI does NOT touch or escalate the Issue (human-owned task).
 * - When `AI` is present, only Low Impact x Low Severity tasks proceed to InProgress;
 *   Medium/High tasks escalate to Wait for human architectural/splitting decision.
 */
export function evaluateImplementationEligibility(
  labelNames: string[] = [],
  aiLabel: string = "AI",
): EligibilityDecision {
  if (!hasAiLabel(labelNames, aiLabel)) {
    return {
      eligible: false,
      skipWithoutEscalation: true,
      nextStatusOnReject: null,
      reason: `Issue does not carry required "${aiLabel}" label; skipping AI implementation.`,
    };
  }

  const normalized = new Set(labelNames.map((l) => String(l).toLowerCase()));
  const isLowImpact = normalized.has("impact:low");
  const isLowSeverity = normalized.has("severity:low");
  const eligible = isLowImpact && isLowSeverity;

  return {
    eligible,
    skipWithoutEscalation: false,
    nextStatusOnReject: eligible ? null : "wait",
    reason: eligible
      ? `Label "${aiLabel}", impact:low, and severity:low are all present.`
      : `Issue has "${aiLabel}" label, but requires both impact:low and severity:low (current labels: ${labelNames.join(", ") || "none"}). Escalating to Wait for human decision.`,
  };
}

/**
 * Gate 2 (InReview -> InReview | Wait):
 * Combines mechanical diff guardrails and AI semantic re-evaluation.
 * Any violation or risk escalation moves the Issue to Wait for human judgment.
 */
export function evaluateReviewGateVerdict({
  guardrailResult,
  aiJudgeResult,
}: {
  guardrailResult: Pick<GuardrailEvaluationResult, "passed">;
  aiJudgeResult: AiJudgeOutput;
}): ReviewGateVerdict {
  const impact = normalizeRiskLevel(aiJudgeResult?.impact, "Medium");
  const severity = normalizeRiskLevel(aiJudgeResult?.severity, "Medium");
  const specAligned = aiJudgeResult?.spec_aligned === true;
  const hardPassed = guardrailResult?.passed === true;

  const eligible =
    hardPassed && impact === "Low" && severity === "Low" && specAligned;

  const verdictHeader = eligible
    ? "✅ **AI Review Gate: Auto-Release Eligible (`Impact: Low` / `Severity: Low`)**"
    : `🛑 **AI Review Gate: Escalated to Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`;

  const nextStepGuide = eligible
    ? "人間のレビュアーがこのPRを **Approve** すると、自動的に `Release` レーンへ移動し、マージ＆リリース検証が実行されます。"
    : "リスク基準超過または仕様確認事項が検出されたため、カンバンを **`Wait`** に移動しました。人間が内容を確認・判断し、手動対応または修正を行ってください。";

  return {
    eligible,
    nextIssueStatusKey: eligible ? "inreview" : "wait",
    impact,
    severity,
    specAligned,
    hardPassed,
    verdictHeader,
    nextStepGuide,
  };
}

/**
 * Gate 3 (Approve: InReview -> Release | Wait | Skip):
 * Determines whether a human-approved PR should auto-merge and move to Release.
 * Non-AI PRs/Issues (without `aiLabel`) are skipped cleanly without escalation.
 */
export function evaluateReleasePromotion({
  prState,
  labelNames = [],
  linkedIssueLabels = [],
  aiLabel = "AI",
}: {
  prState: string;
  labelNames?: string[];
  linkedIssueLabels?: string[];
  aiLabel?: string;
}): ReleasePromotionDecision {
  if (String(prState).toUpperCase() !== "OPEN") {
    return {
      shouldPromote: false,
      escalateToWait: false,
      reason: `PR state is "${prState}" (must be OPEN).`,
    };
  }

  const isAiOwned =
    hasAiLabel(labelNames, aiLabel) || hasAiLabel(linkedIssueLabels, aiLabel);
  if (!isAiOwned) {
    return {
      shouldPromote: false,
      escalateToWait: false,
      reason: `Neither PR nor linked Issue carries "${aiLabel}" label; skipping AI auto-release.`,
    };
  }

  const normalized = new Set(labelNames.map((l) => String(l).toLowerCase()));
  if (normalized.has("auto-release:blocked")) {
    return {
      shouldPromote: false,
      escalateToWait: true,
      reason: "PR carries auto-release:blocked; escalating Issue to Wait for human release decision.",
    };
  }

  if (!normalized.has("auto-release:eligible")) {
    return {
      shouldPromote: false,
      escalateToWait: true,
      reason: "PR does not carry auto-release:eligible; escalating Issue to Wait.",
    };
  }

  return {
    shouldPromote: true,
    escalateToWait: false,
    reason: "PR is OPEN, approved, and marked auto-release:eligible.",
  };
}

/**
 * Loop Quota Policy: Prevents backlog flooding when discovering next improvement issues.
 */
export function evaluateDiscoveryQuota({
  loopConfig = {},
  openAiBacklogCount = 0,
}: {
  loopConfig?: Partial<LoopConfig>;
  openAiBacklogCount?: number;
}): DiscoveryQuotaDecision {
  if (loopConfig.enabled === false) {
    return {
      shouldDiscover: false,
      reason: "Autonomous loop discovery is disabled in ai-loop.config.json.",
    };
  }
  const maxAllowed = Number(loopConfig.maxOpenAiBacklogIssues ?? 2);
  if (openAiBacklogCount >= maxAllowed) {
    return {
      shouldDiscover: false,
      reason: `Open AI-discovered backlog issues (${openAiBacklogCount}) reached limit (${maxAllowed}).`,
    };
  }
  return {
    shouldDiscover: true,
    reason: `Open AI backlog count (${openAiBacklogCount}/${maxAllowed}) is below threshold.`,
  };
}
