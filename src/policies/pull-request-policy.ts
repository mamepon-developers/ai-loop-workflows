import { renderTemplateString } from "../core/template-engine.ts";
import type { TemplateVariables } from "../core/template-engine.ts";
import { extractLinkedIssueNumber } from "./risk-policy.ts";

export interface PullRequestTitleVariables {
  ISSUE_NUMBER: number | string;
  ISSUE_TITLE: string;
  HEAD_BRANCH?: string;
  BASE_BRANCH?: string;
}

export type LinkedIssueKeyword = "Refs" | "Closes";

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const SHELL_DANGEROUS_RE = /["`$\\]/g;

function sanitizePullRequestTitle(raw: string): string {
  return raw
    .replace(CONTROL_CHARS_RE, " ")
    .replace(SHELL_DANGEROUS_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function expandTitle(
  template: string,
  variables: PullRequestTitleVariables,
): string {
  const vars: TemplateVariables = {
    ISSUE_NUMBER: variables.ISSUE_NUMBER,
    ISSUE_TITLE: variables.ISSUE_TITLE,
    HEAD_BRANCH: variables.HEAD_BRANCH ?? "",
    BASE_BRANCH: variables.BASE_BRANCH ?? "",
  };
  return sanitizePullRequestTitle(renderTemplateString(String(template ?? ""), vars));
}

/**
 * Expands a PR title template (`{{ISSUE_NUMBER}}` / `{{ISSUE_TITLE}}` / `{{HEAD_BRANCH}}` / `{{BASE_BRANCH}}`),
 * replaces newlines/control characters with spaces, strips shell-dangerous characters (`"`, `` ` ``, `$`, `\`),
 * and falls back to `fallbackTemplate` when the result is empty.
 */
export function renderPullRequestTitle(
  template: string | null | undefined,
  variables: PullRequestTitleVariables,
  fallbackTemplate: string,
): string {
  const primary = expandTitle(String(template ?? ""), variables);
  if (primary) return primary;
  return expandTitle(fallbackTemplate, variables);
}

/**
 * Ensures the PR body contains a linked Issue reference recognized by `extractLinkedIssueNumber()`.
 * Returns the body unchanged when it already resolves to `issueNumber`; otherwise prepends
 * `<keyword> #<issueNumber>` followed by a blank line.
 */
export function ensureLinkedIssueReference(
  body: string | null | undefined,
  issueNumber: number,
  keyword: LinkedIssueKeyword = "Refs",
): string {
  const current = String(body ?? "");
  if (extractLinkedIssueNumber(current) === issueNumber) return current;
  const reference = `${keyword} #${issueNumber}`;
  const rest = current.replace(/^\s*\n/, "");
  return rest ? `${reference}\n\n${rest}` : reference;
}
