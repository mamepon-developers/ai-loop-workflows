import type {
  AiJudgeOutput,
  DiscoveryQuotaDecision,
  EligibilityDecision,
  GuardrailEvaluationResult,
  LoopConfig,
  ReleasePromotionDecision,
  ReviewGateVerdict,
  RiskLevel,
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

export function extractLinkedIssueNumber(
  text: string | null | undefined,
): number | null {
  const match = String(text ?? "").match(
    /\b(?:Closes|Fixes|Resolves)\s+#(\d+)\b/i,
  );
  return match ? Number(match[1]) : null;
}

export function evaluateImplementationEligibility(
  labelNames: string[] = [],
): EligibilityDecision {
  const normalized = new Set(labelNames.map((l) => String(l).toLowerCase()));
  const isLowImpact = normalized.has("impact:low");
  const isLowSeverity = normalized.has("severity:low");
  const eligible = isLowImpact && isLowSeverity;

  return {
    eligible,
    reason: eligible
      ? "Both impact:low and severity:low are present."
      : `Requires both impact:low and severity:low (current labels: ${labelNames.join(", ") || "none"}).`,
  };
}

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
    : `🛑 **AI Review Gate: Auto-Release Blocked (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`;

  const nextStepGuide = eligible
    ? "人間のレビュアーがこのPRを **Approve** すると、自動的に `Release` レーンへ移動し、マージ＆デプロイが実行されます。"
    : "リスク基準を超過したため、Approve後の自動マージ・自動Releaseは停止されました。人間が慎重に確認し、手動でマージ・リリースを行ってください。";

  return {
    eligible,
    impact,
    severity,
    specAligned,
    hardPassed,
    verdictHeader,
    nextStepGuide,
  };
}

export function evaluateReleasePromotion({
  prState,
  labelNames = [],
}: {
  prState: string;
  labelNames?: string[];
}): ReleasePromotionDecision {
  if (String(prState).toUpperCase() !== "OPEN") {
    return {
      shouldPromote: false,
      reason: `PR state is "${prState}" (must be OPEN).`,
    };
  }

  const normalized = new Set(labelNames.map((l) => String(l).toLowerCase()));
  if (normalized.has("auto-release:blocked")) {
    return {
      shouldPromote: false,
      reason: "PR carries auto-release:blocked; manual merge required.",
    };
  }

  if (!normalized.has("auto-release:eligible")) {
    return {
      shouldPromote: false,
      reason: "PR does not carry auto-release:eligible.",
    };
  }

  return {
    shouldPromote: true,
    reason: "PR is OPEN, approved, and marked auto-release:eligible.",
  };
}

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
