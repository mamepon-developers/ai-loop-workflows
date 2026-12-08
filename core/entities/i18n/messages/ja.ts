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
  revisionReviewWord: "レビュー",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}${reviewRef}の指摘（Round ${iteration}/${maxIterations}）を反映しました。`,
  revisionResumedFromWaitNote:
    "⏯️ `Wait` から人間の再開指示（`status:ready`）を受けて対応しました。",
  revisionCommitLabel: (commitSha: string): string =>
    `**コミット**: ${commitSha}`,
  revisionSummaryHeading: "### 修正サマリー",
  revisionSummaryFailed: "（要約生成に失敗しました）",
  revisionChangedFilesHeading: "### 変更ファイル",
  revisionSummaryTruncatedNotice: "\n\n…(文字数上限のため省略)",
  reviewOverallCommentHeading: (author: string): string =>
    `### レビュー全体コメント (@${author})`,
  reviewInlineCommentsHeading: "### ファイル・行単位のインライン指摘",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### 指摘 ${index}: \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `自動手直し回数が上限（${maxIterations}回）を超過しました（今回: ${iteration}回目）。`,
  revisionNoActionableFeedbackReason:
    "変更要求に具体的な指摘が含まれていません。",
  autoRebaseDisabledWaitReason: "自動リベース無効のため Wait へ退避。",
  protectedPathConflictReason: (filePath: string): string =>
    `保護パス（\`${filePath}\`）にコンフリクト。`,
  anthropicAuthMissingReason: "Anthropic 認証未設定。",
};
