{{VERDICT_HEADER}}

| 检查项 | 结果 |
| :--- | :--- |
| 目标 Pull Request | #{{PR_NUMBER}} |
| 变更规模 | {{CHANGED_FILES_COUNT}} 个文件 / 共 {{TOTAL_LINES_CHANGED}} 行 |
| 硬性约束检查 | `{{HARD_GUARDRAIL_PASSED}}` |
| AI 重新评估的 Impact / Severity | **{{AI_IMPACT}}** / **{{AI_SEVERITY}}**（规格一致：`{{SPEC_ALIGNED}}`） |

**AI 审计意见**：{{AI_REASON}}
{{VIOLATIONS_SECTION}}
> {{NEXT_STEP_GUIDE}}
