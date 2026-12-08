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
}
