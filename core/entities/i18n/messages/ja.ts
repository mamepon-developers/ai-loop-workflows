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
  allowedRiskCellSeparator: "・",
  noAllowedRiskCells: "なし（すべて人間判断）",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `\`${label}\` ラベルが付与されているため、人間の対応が必要です。`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `リスク判定（Impact × Severity）が AI 自動実装の許可範囲外のため、人間の対応が必要です（許可: ${allowedCells}）。`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI Review Gate: Auto-Release Eligible (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI Review Gate: Escalated to Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "人間のレビュアーがこのPRを **Approve** すると、自動的に `Release` レーンへ移動し、マージ＆リリース検証が実行されます。",
  gate2NextStepWait:
    "リスク基準超過または仕様確認事項が検出されたため、カンバンを **`Wait`** に移動しました。",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### コメント ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(長文のため省略)",
  noSupplementalComments: "(補足コメントなし)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(古いコメント ${count} 件は文字数上限のため省略されました)*`,
};
