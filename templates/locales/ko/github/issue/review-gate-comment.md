{{VERDICT_HEADER}}

| 확인 항목 | 결과 |
| :--- | :--- |
| 대상 Pull Request | #{{PR_NUMBER}} |
| 변경 규모 | {{CHANGED_FILES_COUNT}}개 파일 / 총 {{TOTAL_LINES_CHANGED}}행 |
| 하드 가드레일 검사 | `{{HARD_GUARDRAIL_PASSED}}` |
| AI 재평가 Impact / Severity | **{{AI_IMPACT}}** / **{{AI_SEVERITY}}** (사양 정합: `{{SPEC_ALIGNED}}`) |

**AI 감사 코멘트**: {{AI_REASON}}
{{VIOLATIONS_SECTION}}
> {{NEXT_STEP_GUIDE}}
