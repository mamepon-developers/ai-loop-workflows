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
  readonly revisionReviewWord: string;
  readonly revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ) => string;
  readonly revisionResumedFromWaitNote: string;
  readonly revisionCommitLabel: (commitSha: string) => string;
  readonly revisionSummaryHeading: string;
  readonly revisionSummaryFailed: string;
  readonly revisionChangedFilesHeading: string;
  readonly revisionSummaryTruncatedNotice: string;
  readonly reviewOverallCommentHeading: (author: string) => string;
  readonly reviewInlineCommentsHeading: string;
  readonly reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ) => string;
  readonly revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ) => string;
  readonly revisionNoActionableFeedbackReason: string;
  readonly autoRebaseDisabledWaitReason: string;
  readonly protectedPathConflictReason: (filePath: string) => string;
  readonly anthropicAuthMissingReason: string;
}
