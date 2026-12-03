import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PROMPTS_DIR, TEMPLATES_DIR } from "./paths.ts";

export type TemplateVariables = Record<
  string,
  string | number | boolean | null | undefined
>;

/**
 * Single-pass placeholder renderer for `{{VARIABLE_NAME}}`.
 * Immune to recursive expansion and special `$` replacement patterns inside user or diff content.
 */
export function renderTemplateString(
  template: string,
  variables: TemplateVariables = {},
): string {
  return template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match: string, key: string) => {
    if (Object.prototype.hasOwnProperty.call(variables, key)) {
      return String(variables[key] ?? "");
    }
    return match;
  });
}

export function renderPrompt(
  promptFileName: string,
  variables: TemplateVariables = {},
): string {
  const filePath = resolve(PROMPTS_DIR, promptFileName);
  const raw = readFileSync(filePath, "utf8");
  return renderTemplateString(raw, variables);
}

export function renderMarkdownTemplate(
  templateFileName: string,
  variables: TemplateVariables = {},
): string {
  const filePath = resolve(TEMPLATES_DIR, templateFileName);
  const raw = readFileSync(filePath, "utf8");
  return renderTemplateString(raw, variables);
}

export const PR_SECTION_START = "<!-- ai-pr-link-start -->";
export const PR_SECTION_END = "<!-- ai-pr-link-end -->";

/**
 * Inserts or updates a `## Pull Request` section at the very top of an Issue body
 * idempotently while preserving all existing specification content below it.
 */
export function upsertPullRequestSection(
  issueBody: string | null | undefined,
  prUrl: string,
): string {
  const block = `${PR_SECTION_START}\n## Pull Request\n- ${prUrl.trim()}\n${PR_SECTION_END}`;
  const current = String(issueBody ?? "");
  const startIdx = current.indexOf(PR_SECTION_START);
  const endIdx = current.indexOf(PR_SECTION_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = current.slice(0, startIdx);
    const after = current
      .slice(endIdx + PR_SECTION_END.length)
      .replace(/^\r?\n+/, "");
    return after ? `${before}${block}\n\n${after}` : `${before}${block}`;
  }

  const trimmedCurrent = current.replace(/^\r?\n+/, "");
  return trimmedCurrent ? `${block}\n\n${trimmedCurrent}` : block;
}
