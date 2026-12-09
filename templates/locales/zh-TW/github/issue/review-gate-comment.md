{{VERDICT_HEADER}}

| 檢查項目 | 結果 |
| :--- | :--- |
| 目標 Pull Request | #{{PR_NUMBER}} |
| 變更規模 | {{CHANGED_FILES_COUNT}} 個檔案 / 共 {{TOTAL_LINES_CHANGED}} 行 |
| 硬性防護規則檢查 | `{{HARD_GUARDRAIL_PASSED}}` |
| AI 重新評估的 Impact / Severity | **{{AI_IMPACT}}** / **{{AI_SEVERITY}}**（規格一致：`{{SPEC_ALIGNED}}`） |

**AI 稽核意見**：{{AI_REASON}}
{{VIOLATIONS_SECTION}}
> {{NEXT_STEP_GUIDE}}
