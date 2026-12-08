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
};
