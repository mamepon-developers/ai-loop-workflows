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
