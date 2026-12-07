import { inject, injectable } from "inversify";
import {
  DEFAULT_AI_LABEL,
  LABEL_HUMAN_DECISION_REQUIRED,
  SPEC_GENERATED_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  ReviewGateVerdictDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { RiskLevelValue } from "../../../core/entities/vo/index.ts";
import {
  KanbanStatus,
  LabelName,
  RISK_LEVEL_VALUES,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  Gate1DecisionDto,
  IRiskLogic,
  SpecWriteEligibilityDto,
} from "../interfaces/IRiskLogic.ts";
import { DEFAULT_RISK_MATRIX_DTO } from "./ConfigLogic.ts";

const strOf = (l: LabelName | string): string =>
  l instanceof LabelName ? l.getValue() : String(l);
const parseLevel = (
  raw: string | null | undefined,
  fb: RiskLevelValue,
): RiskLevelValue => {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  return v === "low"
    ? "Low"
    : v === "medium"
      ? "Medium"
      : v === "high"
        ? "High"
        : fb;
};

@injectable()
export class RiskLogic implements IRiskLogic {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
  ) {}
  normalizeImpact(
    raw?: string | null,
    fallback: RiskLevelValue = "Medium",
  ): RiskImpact {
    return new RiskImpact(parseLevel(raw, fallback));
  }
  normalizeSeverity(
    raw?: string | null,
    fallback: RiskLevelValue = "Medium",
  ): RiskSeverity {
    return new RiskSeverity(parseLevel(raw, fallback));
  }
  hasLabel(
    labels: readonly (LabelName | string)[],
    target: LabelName | string,
  ): boolean {
    const t = (strOf(target).trim() || DEFAULT_AI_LABEL).toLowerCase();
    return labels.some((l) => strOf(l).trim().toLowerCase() === t);
  }
  hasHumanDecisionRequiredLabel(
    labels: readonly (LabelName | string)[],
  ): boolean {
    return this.hasLabel(labels, LABEL_HUMAN_DECISION_REQUIRED);
  }
  isAllowedInMatrix(
    impact: RiskImpact | null,
    severity: RiskSeverity | null,
    matrix: RiskMatrixDto = DEFAULT_RISK_MATRIX_DTO,
  ): boolean {
    return Boolean(
      impact && severity && matrix[impact.getValue()]?.[severity.getValue()],
    );
  }
  formatAllowedRiskCells(
    matrix: RiskMatrixDto = DEFAULT_RISK_MATRIX_DTO,
  ): string {
    const cells = RISK_LEVEL_VALUES.flatMap((i) =>
      RISK_LEVEL_VALUES.filter((s) => matrix[i]?.[s]).map(
        (s) => `\`${i} × ${s}\``,
      ),
    );
    return cells.length > 0 ? cells.join("・") : "なし（すべて人間判断）";
  }
  extractRiskFromLabels(labels: readonly (LabelName | string)[]): {
    readonly impact: RiskImpact | null;
    readonly severity: RiskSeverity | null;
  } {
    const set = new Set(labels.map((l) => strOf(l).trim().toLowerCase())),
      pick = (p: "impact" | "severity"): RiskLevelValue | null =>
        set.has(`${p}:high`)
          ? "High"
          : set.has(`${p}:medium`)
            ? "Medium"
            : set.has(`${p}:low`)
              ? "Low"
              : null;
    const i = pick("impact"),
      s = pick("severity");
    return {
      impact: i ? new RiskImpact(i) : null,
      severity: s ? new RiskSeverity(s) : null,
    };
  }
  isIssueBodyEmptyOrCommentsOnly(body?: string | null): boolean {
    return (
      String(body ?? "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<!--[\s\S]*$/, "")
        .trim() === ""
    );
  }
  shouldDeferBlankIssueSpec({
    needsHumanDecision,
    issueBody,
  }: {
    readonly needsHumanDecision: boolean;
    readonly issueBody?: string | null;
  }): boolean {
    return (
      needsHumanDecision === true &&
      this.isIssueBodyEmptyOrCommentsOnly(issueBody)
    );
  }
  evaluateSpecInitialStatus(): KanbanStatus {
    return KanbanStatus.Backlog;
  }

  evaluateGate1({
    labels,
    aiLabel = DEFAULT_AI_LABEL,
    guardrails,
  }: Parameters<IRiskLogic["evaluateGate1"]>[0]): Gate1DecisionDto {
    const aiName = strOf(aiLabel).trim() || DEFAULT_AI_LABEL;
    if (!this.hasLabel(labels, aiName))
      return {
        eligible: false,
        skipWithoutEscalation: true,
        nextStatusOnReject: null,
        reason: `Missing "${aiName}" label.`,
      };
    if (this.hasHumanDecisionRequiredLabel(labels))
      return {
        eligible: false,
        skipWithoutEscalation: false,
        nextStatusOnReject: KanbanStatus.Wait,
        reason: `Carries "${LABEL_HUMAN_DECISION_REQUIRED}".`,
      };
    if (guardrails?.gate1?.enabled === false)
      return {
        eligible: true,
        skipWithoutEscalation: false,
        nextStatusOnReject: null,
        reason: "Gate 1 disabled.",
      };
    const { impact, severity } = this.extractRiskFromLabels(labels);
    if (
      (!impact || !severity) &&
      guardrails?.gate1?.requireRiskLabels === false
    )
      return {
        eligible: true,
        skipWithoutEscalation: false,
        nextStatusOnReject: null,
        reason: "Missing risk labels allowed.",
      };
    const matrix = guardrails?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
      eligible = this.isAllowedInMatrix(impact, severity, matrix);
    return {
      eligible,
      skipWithoutEscalation: false,
      nextStatusOnReject: eligible ? null : KanbanStatus.Wait,
      reason: eligible
        ? "AI-eligible risk."
        : `Risk requires human handling (allowed: ${this.formatAllowedRiskCells(matrix)}).`,
    };
  }

  evaluateGate2({
    guardrailResult,
    aiJudgeResult,
    guardrails,
  }: Parameters<IRiskLogic["evaluateGate2"]>[0]): ReviewGateVerdictDto {
    const impact = this.normalizeImpact(aiJudgeResult?.impact, "Medium"),
      severity = this.normalizeSeverity(aiJudgeResult?.severity, "Medium"),
      specAligned = aiJudgeResult?.spec_aligned === true,
      hardPassed = guardrailResult?.passed === true,
      g2 = guardrails?.gate2;
    const riskPassed =
      g2?.checkRiskMatrix === false
        ? true
        : this.isAllowedInMatrix(
            impact,
            severity,
            guardrails?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
          );
    const eligible =
      g2?.enabled === false
        ? true
        : hardPassed &&
          riskPassed &&
          (g2?.checkSpecAlignment === false ? true : specAligned);
    return {
      eligible,
      nextStatus: eligible ? KanbanStatus.InReview : KanbanStatus.Wait,
      impact,
      severity,
      specAligned,
      hardPassed,
      verdictHeader: eligible
        ? `✅ **AI Review Gate: Auto-Release Eligible (\`Impact: ${impact.getValue()}\` / \`Severity: ${severity.getValue()}\`)**`
        : `🛑 **AI Review Gate: Escalated to Wait (\`Impact: ${impact.getValue()}\` / \`Severity: ${severity.getValue()}\`)**`,
      nextStepGuide: eligible
        ? "人間のレビュアーがこのPRを **Approve** すると、自動的に `Release` レーンへ移動し、マージ＆リリース検証が実行されます。"
        : "リスク基準超過または仕様確認事項が検出されたため、カンバンを **`Wait`** に移動しました。",
    };
  }

  evaluateSpecWriteEligibility({
    eventAction,
    issueState,
    issueBody = "",
    currentLabels,
    issueEvents = [],
    aiLabel = DEFAULT_AI_LABEL,
    hasParent = false,
    subIssueCount = 0,
    boardStatusOptionName = "",
    boardStatuses,
  }: Parameters<
    IRiskLogic["evaluateSpecWriteEligibility"]
  >[0]): SpecWriteEligibilityDto {
    const labelStatus = this.kanbanLogic.resolveLatestStatus(
        currentLabels,
        issueEvents,
      ),
      effectiveStatus =
        labelStatus ??
        (boardStatuses
          ? this.kanbanLogic.resolveStatusFromBoardOption(
              boardStatusOptionName,
              boardStatuses,
            )
          : null);
    const isProject =
        !hasParent &&
        (labelStatus?.equals(KanbanStatus.Project) ||
          labelStatus?.equals(KanbanStatus.Done) ||
          subIssueCount > 0),
      hasMarker = String(issueBody ?? "").includes(SPEC_GENERATED_MARKER);
    if (
      String(eventAction ?? "")
        .trim()
        .toLowerCase() === "labeled"
    ) {
      if (this.hasHumanDecisionRequiredLabel(currentLabels))
        return {
          eligible: false,
          effectiveStatus,
          syncProjectBoard: false,
          reason: `Carries "${LABEL_HUMAN_DECISION_REQUIRED}"; skipping labeled spec generation.`,
        };
      const ok =
        String(issueState ?? "")
          .trim()
          .toLowerCase() === "open" &&
        this.hasLabel(currentLabels, aiLabel) &&
        !isProject &&
        !hasParent &&
        !hasMarker &&
        Boolean(effectiveStatus?.equals(KanbanStatus.Backlog)) &&
        this.isIssueBodyEmptyOrCommentsOnly(issueBody);
      return {
        eligible: ok,
        effectiveStatus,
        syncProjectBoard: false,
        reason: ok
          ? "Eligible labeled Backlog Issue."
          : "Ineligible for labeled spec generation.",
      };
    }
    return isProject
      ? {
          eligible: false,
          effectiveStatus,
          syncProjectBoard: true,
          reason: "Project parent issue.",
        }
      : {
          eligible: !hasParent && !hasMarker,
          effectiveStatus,
          syncProjectBoard: false,
          reason:
            !hasParent && !hasMarker ? "Eligible." : "Child or already marked.",
        };
  }
}
