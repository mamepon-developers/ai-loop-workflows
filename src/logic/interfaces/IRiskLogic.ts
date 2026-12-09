import type {
  GuardrailEvaluationDto,
  GuardrailsConfigDto,
  ReviewGateVerdictDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  KanbanStatus,
  LabelName,
  RiskImpact,
  RiskLevelValue,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
import type { IssueEventInputDto } from "./IKanbanLogic.ts";
export type Gate1DecisionDto = {
  readonly eligible: boolean;
  readonly skipWithoutEscalation: boolean;
  readonly nextStatusOnReject: KanbanStatus | null;
  readonly reason: string;
};
export type AiJudgeResultInputDto = {
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly spec_aligned?: boolean | null;
};
export type SpecWriteEligibilityDto = {
  readonly eligible: boolean;
  readonly effectiveStatus: KanbanStatus | null;
  readonly syncProjectBoard: boolean;
  readonly reason: string;
};
export interface IRiskLogic {
  normalizeImpact(raw?: string | null, fallback?: RiskLevelValue): RiskImpact;
  normalizeSeverity(
    raw?: string | null,
    fallback?: RiskLevelValue,
  ): RiskSeverity;
  hasLabel(
    labels: readonly (LabelName | string)[],
    target: LabelName | string,
  ): boolean;
  hasHumanDecisionRequiredLabel(
    labels: readonly (LabelName | string)[],
  ): boolean;
  isAllowedInMatrix(
    impact: RiskImpact | null,
    severity: RiskSeverity | null,
    matrix?: RiskMatrixDto,
  ): boolean;
  formatAllowedRiskCells(
    matrix?: RiskMatrixDto,
    locale?: SupportedLocale,
  ): string;
  extractRiskFromLabels(labels: readonly (LabelName | string)[]): {
    readonly impact: RiskImpact | null;
    readonly severity: RiskSeverity | null;
  };
  isIssueBodyEmptyOrCommentsOnly(body?: string | null): boolean;
  shouldDeferBlankIssueSpec(input: {
    readonly needsHumanDecision: boolean;
    readonly issueBody?: string | null;
  }): boolean;
  evaluateSpecInitialStatus(): KanbanStatus;
  evaluateGate1(
    input: {
      readonly labels: readonly (LabelName | string)[];
      readonly aiLabel?: LabelName | string;
      readonly guardrails?: Partial<
        Pick<GuardrailsConfigDto, "riskMatrix" | "gate1">
      >;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): Gate1DecisionDto;
  evaluateGate2(
    input: {
      readonly guardrailResult: Pick<GuardrailEvaluationDto, "passed">;
      readonly aiJudgeResult: AiJudgeResultInputDto;
      readonly guardrails?: Partial<
        Pick<GuardrailsConfigDto, "riskMatrix" | "gate2">
      >;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): ReviewGateVerdictDto;
  evaluateSpecWriteEligibility(
    input: {
      readonly eventAction: string;
      readonly issueState: string;
      readonly issueBody?: string | null;
      readonly currentLabels: readonly (LabelName | string)[];
      readonly issueEvents?: readonly IssueEventInputDto[];
      readonly aiLabel?: LabelName | string;
      readonly hasParent?: boolean;
      readonly subIssueCount?: number;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): SpecWriteEligibilityDto;
}
