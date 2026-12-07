import { PROJECT_INTEGRATION_PR_LINE_MARKER } from "../core/constants.ts";
import { renderTemplateString } from "../core/template-engine.ts";
import type { TemplateVariables } from "../core/template-engine.ts";
import type { RelatedIssueSummary } from "../types/domain.ts";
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

/**
 * Formats the marker-tagged "統合 PR" line embedded in the parent Project Issue body.
 * Without a PR it renders a "未作成" placeholder; with a PR it renders a Markdown link
 * `[#<number>](<html_url>)` (or a bare `#<number>` autolink when the URL is unknown) so that
 * GitHub does not render the number twice (a bare PR URL is itself shortened to `#<number>`).
 * The marker is placed at the end of the line so the visible text still renders as Markdown.
 */
export function formatProjectIntegrationPrLine(
  pr?: { number: number; html_url?: string | null } | null,
): string {
  if (!pr) {
    return `統合 PR: 未作成（全子 Issue が \`Release\` に到達した時点で自動作成されます） ${PROJECT_INTEGRATION_PR_LINE_MARKER}`;
  }
  const url = String(pr.html_url ?? "").trim();
  const link = url ? `[#${pr.number}](${url})` : `#${pr.number}`;
  return `統合 PR: ${link} ${PROJECT_INTEGRATION_PR_LINE_MARKER}`;
}

const FENCE_RE = /^\s*(```|~~~)/;
const BLOCKQUOTE_RE = /^\s*>/;

/**
 * Returns the indexes of the lines (split by "\n", trailing "\r" kept) that are integration PR
 * marker lines: the line must end with the marker and must not sit inside a fenced code block
 * or a blockquote, so quoted/example occurrences of the marker are never rewritten.
 */
function findProjectIntegrationPrLineIndexes(lines: string[]): number[] {
  const indexes: number[] = [];
  let inFence = false;
  lines.forEach((raw, index) => {
    const l = raw.replace(/\r$/, "");
    if (FENCE_RE.test(l)) {
      inFence = !inFence;
      return;
    }
    if (inFence || BLOCKQUOTE_RE.test(l)) return;
    if (l.trimEnd().endsWith(PROJECT_INTEGRATION_PR_LINE_MARKER)) indexes.push(index);
  });
  return indexes;
}

/**
 * Idempotently replaces every integration PR marker line in `body` with `line`, preserving each
 * line's original line ending (`\r\n` bodies edited via the GitHub Web UI stay consistent).
 * When the marker is absent (e.g. a parent decomposed before this feature), `line` is appended
 * after a blank line. Returns the body unchanged when it already contains exactly `line`.
 */
export function upsertProjectIntegrationPrLine(
  body: string | null | undefined,
  line: string,
): string {
  const current = String(body ?? "");
  const lines = current.split("\n");
  const indexes = findProjectIntegrationPrLineIndexes(lines);
  if (indexes.length > 0) {
    for (const index of indexes) {
      lines[index] = lines[index].endsWith("\r") ? `${line}\r` : line;
    }
    return lines.join("\n");
  }
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const trimmed = current.replace(/\s+$/, "");
  return trimmed ? `${trimmed}${eol}${eol}${line}${eol}` : `${line}${eol}`;
}

/**
 * Returns true when the parent Project body still needs the integration PR recorded: either no
 * marker line exists yet, or a marker line still holds the "未作成" placeholder. Used to
 * self-heal bodies left as "未作成" when the PR was opened but the body update failed or raced.
 */
export function isProjectIntegrationPrLinePending(
  body: string | null | undefined,
): boolean {
  const lines = String(body ?? "").split("\n");
  const indexes = findProjectIntegrationPrLineIndexes(lines);
  if (indexes.length === 0) return true;
  const placeholder = formatProjectIntegrationPrLine();
  return indexes.some((i) => lines[i].replace(/\r$/, "").trimEnd() === placeholder);
}

/** Default maximum length (in characters) of the parent Project overview embedded in an integration PR body. */
export const PROJECT_OVERVIEW_MAX_CHARS = 1500;

const NO_PROJECT_OVERVIEW = "(概要なし)";
const NO_SUB_ISSUES = "(子 Issue なし)";
const OVERVIEW_HEADING_RE = /^##\s+(?:\d+\.\s*)?概要(?:・目的)?\s*$/;
const SECTION_BOUNDARY_RE = /^#{1,2}\s/;

function stripLeadingTable(text: string): string {
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i < lines.length && lines[i].trim().startsWith("|")) {
    while (i < lines.length && lines[i].trim().startsWith("|")) i++;
    return lines.slice(i).join("\n");
  }
  return text;
}

function truncateWithEllipsis(text: string, maxChars: number): string {
  const limit = Math.max(1, Math.floor(maxChars));
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  return `${chars.slice(0, Math.max(0, limit - 1)).join("").trimEnd()}…`;
}

/**
 * Extracts the overview of a parent Project Issue body for use in an integration PR.
 * Uses the `## 1. 概要・目的` (or `## 概要`) section when present; otherwise the leading part of the body.
 * HTML comments and a leading risk table are removed, and the result is truncated to `maxChars`
 * with an ellipsis. Returns `(概要なし)` when nothing remains.
 */
export function extractProjectOverview(
  body: string | null | undefined,
  maxChars: number,
): string {
  const cleaned = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "");
  const lines = cleaned.split("\n");
  const headingIndex = lines.findIndex((line) => OVERVIEW_HEADING_RE.test(line.trim()));
  let section: string;
  if (headingIndex >= 0) {
    const rest = lines.slice(headingIndex + 1);
    const end = rest.findIndex((line) => SECTION_BOUNDARY_RE.test(line.trim()));
    section = (end >= 0 ? rest.slice(0, end) : rest).join("\n");
  } else {
    section = cleaned;
  }
  const overview = stripLeadingTable(section).trim();
  if (!overview) return NO_PROJECT_OVERVIEW;
  return truncateWithEllipsis(overview, maxChars);
}

/**
 * Formats sub-Issues as a Markdown list (`- #<number> <title>`) sorted by Issue number ascending.
 * Titles are optional; returns `(子 Issue なし)` for an empty list.
 */
export function formatSubIssueList(
  subIssues: ReadonlyArray<Pick<RelatedIssueSummary, "number" | "title">> | null | undefined,
): string {
  const items = [...(subIssues ?? [])].sort((a, b) => a.number - b.number);
  if (items.length === 0) return NO_SUB_ISSUES;
  return items
    .map((issue) => {
      const title = String(issue.title ?? "").replace(/\s+/g, " ").trim();
      return title ? `- #${issue.number} ${title}` : `- #${issue.number}`;
    })
    .join("\n");
}

export interface ProjectIntegrationPrInput {
  parentNumber: number;
  parentTitle?: string | null;
  parentBody?: string | null;
  subIssues: ReadonlyArray<Pick<RelatedIssueSummary, "number" | "title">>;
  headBranch: string;
  baseBranch: string;
  overviewMaxChars?: number;
}

export interface ProjectIntegrationPrVariables extends TemplateVariables {
  ISSUE_NUMBER: number;
  ISSUE_TITLE: string;
  PROJECT_OVERVIEW: string;
  SUB_ISSUE_LIST: string;
  HEAD_BRANCH: string;
  BASE_BRANCH: string;
}

/**
 * Builds all template variables required by `templates/github/pull-request/project-body.md`.
 */
export function buildProjectIntegrationPrVariables(
  input: ProjectIntegrationPrInput,
): ProjectIntegrationPrVariables {
  return {
    ISSUE_NUMBER: input.parentNumber,
    ISSUE_TITLE: String(input.parentTitle ?? "").replace(/\s+/g, " ").trim(),
    PROJECT_OVERVIEW: extractProjectOverview(
      input.parentBody,
      input.overviewMaxChars ?? PROJECT_OVERVIEW_MAX_CHARS,
    ),
    SUB_ISSUE_LIST: formatSubIssueList(input.subIssues),
    HEAD_BRANCH: input.headBranch,
    BASE_BRANCH: input.baseBranch,
  };
}
