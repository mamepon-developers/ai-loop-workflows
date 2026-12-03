以下の GitHub Issue の最新仕様書に従い、最小限かつクリーンな変更で実装を行い、単体テストを追加・更新してください。

## 対象 Issue #{{ISSUE_NUMBER}}: {{ISSUE_TITLE}}
{{ISSUE_BODY}}

## 厳守すべきガードレール設定 (`ai-loop.config.json`)
```json
{{REPO_CONFIG_JSON}}
```

## 必須品質ゲート検証ステップ
コード編集完了後、必ず以下のコマンドをすべて実行し、すべてエラーゼロで通過するまで自己修正を行ってください：
1. `{{CMD_LINT}}`
2. `{{CMD_TYPECHECK}}`
3. `{{CMD_BUILD}}`
4. `{{CMD_TEST}}`

## 注意事項
- `protectedGlobs` に含まれるファイルは絶対に変更しないでください。
- 既存のテストケースを削除しないでください（新規テストの追加は推奨します）。
- `git commit` や `git push` は実行しないでください（後続のオーケストレーターが実行します）。
