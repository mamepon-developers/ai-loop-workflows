import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { ChecklistItem } from "../types/domain.ts";
import {
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
} from "./constants.ts";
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

function isInsideDirectory(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Resolves a caller-repository-relative template path safely.
 * Returns the absolute file path when it points to an existing regular file inside `repoRoot`,
 * otherwise returns `null` (empty path, absolute path, `..` escape, symlink escape, or missing file).
 */
export function resolveRepoTemplatePath(
  overridePath: string | null | undefined,
  repoRoot: string = process.cwd(),
): string | null {
  const trimmed = String(overridePath ?? "").trim();
  if (!trimmed || isAbsolute(trimmed)) return null;

  const root = resolve(repoRoot);
  const candidate = resolve(root, trimmed);
  if (!isInsideDirectory(root, candidate)) return null;
  if (!existsSync(candidate)) return null;

  try {
    const realRoot = realpathSync(root);
    const realCandidate = realpathSync(candidate);
    if (!isInsideDirectory(realRoot, realCandidate)) return null;
    if (!statSync(realCandidate).isFile()) return null;
    return realCandidate;
  } catch {
    return null;
  }
}

/**
 * Renders a caller-repository custom template when `overridePath` points to a safe existing file
 * inside `repoRoot`; otherwise falls back to the built-in template without throwing.
 */
export function renderMarkdownTemplateWithOverride(
  builtinTemplateFileName: string,
  overridePath: string | null | undefined,
  variables: TemplateVariables = {},
  options: { repoRoot?: string } = {},
): string {
  const requested = String(overridePath ?? "").trim();
  if (requested) {
    const resolved = resolveRepoTemplatePath(
      requested,
      options.repoRoot ?? process.cwd(),
    );
    if (resolved) {
      try {
        return renderTemplateString(readFileSync(resolved, "utf8"), variables);
      } catch (err) {
        console.warn(
          `[template-engine] Failed to read custom template "${requested}"; falling back to built-in "${builtinTemplateFileName}":`,
          err,
        );
      }
    } else {
      console.warn(
        `[template-engine] Custom template "${requested}" is missing or outside the repository; falling back to built-in "${builtinTemplateFileName}".`,
      );
    }
  }
  return renderMarkdownTemplate(builtinTemplateFileName, variables);
}

export const PR_SECTION_START = PR_SECTION_START_MARKER;
export const PR_SECTION_END = PR_SECTION_END_MARKER;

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

const UNCHECKED_BOX_RE = /^(\s*[-*]\s+)\[ \](\s+.+)$/;
const ANY_LIST_ITEM_RE = /^(\s*)[-*]\s+/;
const HEADING_RE = /^\s*#{1,6}\s+/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;

/**
 * Extracts all unchecked Markdown checklist items (`- [ ] ...`) outside fenced code blocks,
 * capturing indented sub-bullets immediately beneath each item for accurate verification.
 */
export function extractUncheckedChecklistItems(
  markdown: string | null | undefined,
): ChecklistItem[] {
  const lines = String(markdown ?? "").split(/\r?\n/);
  const items: ChecklistItem[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = line.match(UNCHECKED_BOX_RE);
    if (!match) continue;

    const baseIndent = match[1].match(/^\s*/)?.[0].length ?? 0;
    const itemText = match[2].trim();
    const detailLines: string[] = [];

    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (FENCE_RE.test(next) || HEADING_RE.test(next)) break;
      if (!next.trim()) break;
      const listMatch = next.match(ANY_LIST_ITEM_RE);
      if (listMatch && listMatch[1].length <= baseIndent) break;
      const nextIndent = next.match(/^\s*/)?.[0].length ?? 0;
      if (!listMatch && nextIndent <= baseIndent) break;
      detailLines.push(next.trim());
    }

    items.push({
      index: items.length,
      text: itemText,
      details: detailLines.join("\n"),
    });
  }

  return items;
}

/**
 * Checks off (`- [ ]` -> `- [x]`) the specified 0-based unchecked checklist item indices
 * outside fenced code blocks while preserving all formatting and indentation.
 */
export function applyVerifiedChecklistIndices(
  markdown: string | null | undefined,
  verifiedIndices: number[] = [],
): string {
  const verifiedSet = new Set(verifiedIndices);
  if (verifiedSet.size === 0) {
    return String(markdown ?? "");
  }

  const lines = String(markdown ?? "").split("\n");
  let inFence = false;
  let currentIndex = 0;

  const updated = lines.map((line) => {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    const match = line.match(UNCHECKED_BOX_RE);
    if (!match) return line;

    const idx = currentIndex++;
    if (verifiedSet.has(idx)) {
      return `${match[1]}[x]${match[2]}`;
    }
    return line;
  });

  return updated.join("\n");
}
