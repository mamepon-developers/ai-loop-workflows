既存の Pull Request に対して人間レビュアーから **変更要求（Request changes）** が届きました。
元 Issue の仕様書および現在の PR 差分を踏まえ、以下のレビュー指摘事項をすべて的確に反映して手直しを行ってください。

## 対象 Pull Request #{{PR_NUMBER}}（関連 Issue #{{ISSUE_NUMBER}}: {{ISSUE_TITLE}}）

### 元 Issue 仕様書
{{ISSUE_BODY}}

### Issue コメント欄での人間の補足指示・仕様回答
{{HUMAN_COMMENTS}}

---

## レビュアーからの変更要求（Round {{ITERATION}} / {{MAX_ITERATIONS}}）
{{REVIEW_FEEDBACK_MARKDOWN}}

---

## 現在の Pull Request 差分 (`git diff`)
```diff
{{CURRENT_PR_DIFF}}
```

## 厳守すべきガードレール設定 (`ai-loop.config.json`)
```json
{{REPO_CONFIG_JSON}}
```

## 必須品質ゲート検証ステップ
修正完了後、必ず以下のコマンドをすべて実行し、すべてエラーゼロで通過するまで自己修正を行ってください：
1. `{{CMD_LINT}}`
2. `{{CMD_TYPECHECK}}`
3. `{{CMD_BUILD}}`
4. `{{CMD_TEST}}`

## 注意事項
- レビュアーの指摘箇所を最小限かつクリーンな変更で解消してください。
- `protectedGlobs` に含まれる保護ファイルは絶対に変更しないでください（もし保護ファイルの変更が不可欠な指摘である場合はファイルを編集せず終了してください。後続処理で安全に人間判断 `Wait` へ退避します）。
- 既存のテストケースを無断で削除しないでください（指摘に伴うテスト期待値の修正や新規テスト追加は可）。
- 自然文による説明・報告や、仕様で別途指定がない新規のユーザー向け文字列は `{{OUTPUT_LANGUAGE}}` に合わせて記述してください。一方、既存コードのコメント・識別子・コード識別子・型名・ファイルパス・JSON のキー名の言語は変更せず原文のまま維持してください。
- `git commit` や `git push` は実行しないでください（後続のオーケストレーターが実行します）。
