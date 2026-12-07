import type {
  IssueNumber,
  KanbanStatus,
  RiskImpact,
  RiskSeverity,
} from "../vo/index.ts";

/** Result of diff guardrail evaluation. */
export interface GuardrailEvaluationDto {
  readonly passed: boolean;
  readonly changedFilesCount: number;
  readonly totalLinesChanged: number;
  readonly changedFiles: readonly string[];
  readonly violations: readonly string[];
}

/** Specification drafted for an Issue by the spec writer. */
export interface SpecDraftDto {
  readonly issueNumber: IssueNumber;
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly needsHumanDecision: boolean;
  readonly decisionReason: string;
  readonly specMarkdown: string;
}

/** Child task produced by Project decomposition. */
export interface ProjectChildTaskDto {
  readonly title: string;
  readonly aiEligible: boolean;
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly specMarkdown: string;
}

/** Result of decomposing a parent Project Issue. */
export interface ProjectDecompositionDto {
  readonly projectIssueNumber: IssueNumber;
  readonly needsHumanDecision: boolean;
  readonly decisionReason: string;
  readonly summary: string;
  readonly tasks: readonly ProjectChildTaskDto[];
}

/** Verdict of the AI review gate. */
export interface ReviewGateVerdictDto {
  readonly eligible: boolean;
  readonly nextStatus: KanbanStatus;
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly specAligned: boolean;
  readonly hardPassed: boolean;
  readonly verdictHeader: string;
  readonly nextStepGuide: string;
}

/** Decision whether to promote an Issue to Release. */
export interface ReleasePromotionDecisionDto {
  readonly issueNumber: IssueNumber;
  readonly shouldPromote: boolean;
  readonly escalateToWait: boolean;
  readonly reason: string;
}
