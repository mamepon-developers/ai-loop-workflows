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
  specBlankDecisionDefaultReason:
    "仕様確定にあたり設計判断・要件の確認が必要です。",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **人間の判断が必要です（Status: \`Backlog\`）**: タイトルのみの Issue のため本文は変更せず、Status は **\`Backlog\`** のまま \`${h}\` ラベルを付与しました。\n\n**確認事項**: ${r}\n\n- 初期 Impact: **${imp}** / 初期 Severity: **${sev}**`,
  specBannerDefaultReason: "仕様確定にあたり設計判断が必要です。",
  specHumanDecisionBanner: (h, r): string =>
    `> ⚠️ **人間の判断が必要です（Status: \`Backlog\` / \`${h}\`）**: ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **作成者初期メモ**: ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` および \`${t}\` がエラーなしで通る。`,
  defaultTestPlanLine: (t): string =>
    `- \`${t}\` を実行し全テストが pass することを確認します。`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **事前調査中にエラーが発生しました**: Status は **\`Backlog\`** のまま \`${h}\` ラベルを付与しました。`,
  decomposeNeedsDecisionDefault:
    "Project 要件に設計判断が必要な箇所があり、安全な子 Issue 分割を一意に確定できませんでした。",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\n補足コメントまたは本文を追記のうえ、再度 \`status:project\`（および \`${ai}\`）ラベルを付与してください。`,
  projectIntegrationBranchNote: (proj, def): string =>
    `統合ブランチ: \`${proj}\`（base: \`${def}\`）— 子 Issue の PR はこのブランチ向けに作成されます。`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **人間対応タスク（Status: \`Backlog\`）**: 保護パス変更またはリスク基準超過を伴うため \`${ai}\` ラベルは付与していません。\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **親 Project**: #${p}（推奨着手順: Step ${s}/${tot}）\n\n`,
  humanHandledBadge: "👤 人間対応",
  decomposedSubIssuesHeading: "## 分割された子 Issue（Sub-issues）",
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **Project タスク分割完了（子 Issue ${cnt} 件を作成）**:\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ 作成済みの子 Issue: ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Project タスク分割中にエラーが発生しました${log}。${partial}`,
  releaseDeploySuccessComment:
    "🚀 **Release デプロイ＆疎通ヘルスチェック検証に成功しました**: **`Release`** に到達したため、本 Issue を完了クローズしました。",
  releaseDeployErrorWaitReason: (log): string =>
    `Release デプロイまたは疎通検証で問題が発生しました${log}。`,
  discoveryDefaultFocusAreas: "リポジトリ全体（保護パスを除く）",
};
