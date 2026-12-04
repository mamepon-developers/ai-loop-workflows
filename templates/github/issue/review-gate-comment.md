{{VERDICT_HEADER}}

| 検証項目 | 結果 |
| :--- | :--- |
| 対象 Pull Request | #{{PR_NUMBER}} |
| 変更規模 | {{CHANGED_FILES_COUNT}} ファイル / 計 {{TOTAL_LINES_CHANGED}} 行 |
| ハード制約チェック | `{{HARD_GUARDRAIL_PASSED}}` |
| AI 再評価 Impact / Severity | **{{AI_IMPACT}}** / **{{AI_SEVERITY}}** (仕様整合: `{{SPEC_ALIGNED}}`) |

**AI監査コメント**: {{AI_REASON}}
{{VIOLATIONS_SECTION}}
> {{NEXT_STEP_GUIDE}}
