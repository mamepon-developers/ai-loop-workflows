## 概要
Refs #{{ISSUE_NUMBER}}

Claude Code により AI 担当領域タスクとして自動実装された Pull Request です。

## レビュー＆自動リリースフロー（`InReview` → `Release`）
1. 後続の **AI Review Gate（関門②）** が実差分（保護パス・変更行数・既存テスト削除・仕様整合性）を再評価し、監査結果を関連 Issue（#{{ISSUE_NUMBER}}）へ記載したうえで本 PR からリンク参照し、`auto-release:eligible` を付与します（判断が必要な逸脱がある場合は `Wait` へ移動します）。
2. 人間が監査結果とコードを確認して **Approve** すると、`auto-release:eligible` の場合は自動で Squash Merge され、カンバンが **`Release`** へ移動します（※最終的な **`Done`** への移動はリリース確認後に人間が行います）。
