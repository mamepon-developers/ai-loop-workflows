export interface MessageCatalog {
  readonly none: string;
  readonly noBody: string;
  readonly unlimited: string;
  readonly noInvestigation: string;
  readonly runLogSuffix: (url?: string | null) => string;
  readonly detectedHardViolationsHeader: string;
  readonly projectIntegrationPrCreatedLine: (
    prRef: string,
    marker: string,
  ) => string;
  readonly projectIntegrationPrPendingLine: (marker: string) => string;
  readonly waitEscalationComment: (reason: string) => string;
  readonly noOverview: string;
  readonly noSubIssues: string;
  readonly parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ) => string;
  readonly allowedRiskCellSeparator: string;
  readonly noAllowedRiskCells: string;
  readonly gate1HumanDecisionLabelReason: (label: string) => string;
  readonly gate1RiskOutsideAllowedMatrixReason: (
    allowedCells: string,
  ) => string;
  readonly gate2VerdictEligibleHeader: (
    impact: string,
    severity: string,
  ) => string;
  readonly gate2VerdictWaitHeader: (impact: string, severity: string) => string;
  readonly gate2NextStepEligible: string;
  readonly gate2NextStepWait: string;
  readonly humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ) => string;
  readonly commentTruncatedSuffix: string;
  readonly noSupplementalComments: string;
  readonly omittedOlderCommentsNotice: (count: number | string) => string;
}
