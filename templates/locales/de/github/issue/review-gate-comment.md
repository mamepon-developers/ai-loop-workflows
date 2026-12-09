{{VERDICT_HEADER}}

| Prüfpunkt | Ergebnis |
| :--- | :--- |
| Ziel-Pull-Request | #{{PR_NUMBER}} |
| Änderungsumfang | {{CHANGED_FILES_COUNT}} Dateien / insgesamt {{TOTAL_LINES_CHANGED}} Zeilen |
| Prüfung harter Guardrails | `{{HARD_GUARDRAIL_PASSED}}` |
| Von der KI neu bewerteter Impact / Severity | **{{AI_IMPACT}}** / **{{AI_SEVERITY}}** (Spezifikationskonform: `{{SPEC_ALIGNED}}`) |

**KI-Prüfkommentar**: {{AI_REASON}}
{{VIOLATIONS_SECTION}}
> {{NEXT_STEP_GUIDE}}
