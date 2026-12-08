import type { MessageCatalog } from "../MessageCatalog.ts";

export const jaMessages: MessageCatalog = {
  none: "(なし)",
  noBody: "(本文なし)",
  unlimited: "上限なし",
  noInvestigation: "（調査結果なし）",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? `（実行ログ: ${trimmed}）` : "";
  },
  detectedHardViolationsHeader: "**検出されたハード制約違反**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `統合 PR: ${prRef} ${marker}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `統合 PR: 未作成（全子 Issue が \`Release\` に到達した時点で自動作成されます） ${marker}`,
  waitEscalationComment: (reason: string): string =>
    `⚠️ **人間の判断が必要なため \`Wait\` へ移動しました**\n\n${reason}`,
  noOverview: "(概要なし)",
  noSubIssues: "(子 Issue なし)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 親 Project #${parentIssueNumber} の統合ブランチ向け PR です（base: \`${baseBranch}\`）。`,
};
