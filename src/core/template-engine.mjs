import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PROMPTS_DIR, TEMPLATES_DIR } from "./paths.mjs";

export function renderTemplateString(template, variables = {}) {
  return template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(variables, key)) {
      return String(variables[key] ?? "");
    }
    return match;
  });
}

export function renderPrompt(promptFileName, variables = {}) {
  const filePath = resolve(PROMPTS_DIR, promptFileName);
  const raw = readFileSync(filePath, "utf8");
  return renderTemplateString(raw, variables);
}

export function renderMarkdownTemplate(templateFileName, variables = {}) {
  const filePath = resolve(TEMPLATES_DIR, templateFileName);
  const raw = readFileSync(filePath, "utf8");
  return renderTemplateString(raw, variables);
}
