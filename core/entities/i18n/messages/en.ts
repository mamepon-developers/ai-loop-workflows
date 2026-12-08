import type { MessageCatalog } from "../MessageCatalog.ts";

export const enMessages: MessageCatalog = {
  none: "(none)",
  noBody: "(no body)",
  unlimited: "unlimited",
  noInvestigation: "(no investigation notes)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (run log: ${trimmed})` : "";
  },
  detectedHardViolationsHeader: "**Detected Hard Guardrail Violations**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `Integration PR: ${prRef} ${marker}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `Integration PR: Pending (automatically created once all sub-issues reach \`Release\`) ${marker}`,
  waitEscalationComment: (reason: string): string =>
    `⚠️ **Moved to \`Wait\` because a human decision is required**\n\n${reason}`,
  noOverview: "(no overview)",
  noSubIssues: "(no sub-issues)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 This PR targets the integration branch of parent Project #${parentIssueNumber} (base: \`${baseBranch}\`).`,
  allowedRiskCellSeparator: ", ",
  noAllowedRiskCells: "none (all require human decision)",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `Human action is required because the \`${label}\` label is attached.`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `Risk level (Impact × Severity) is outside the allowed matrix for autonomous AI implementation; human action is required (allowed: ${allowedCells}).`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI Review Gate: Auto-Release Eligible (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI Review Gate: Escalated to Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "Once a human reviewer **Approves** this PR, it will automatically move to the `Release` lane for merge and release verification.",
  gate2NextStepWait:
    "Moved Kanban status to **`Wait`** because risk thresholds were exceeded or specification alignment requires review.",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### Comment ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(truncated due to length)",
  noSupplementalComments: "(no supplemental comments)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(${count} older comment(s) omitted due to character limit)*`,
};
