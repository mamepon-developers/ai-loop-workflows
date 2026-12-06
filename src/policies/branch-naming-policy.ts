import { BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER } from "../core/constants.ts";

/** Sample Issue number used to validate that a pattern expands to a valid branch name. */
const SAMPLE_ISSUE_NUMBER = 1;

/** Characters forbidden anywhere in a Git ref name (see `git check-ref-format`). */
const FORBIDDEN_REF_CHARS = /[~^:?*[\\]/;

/**
 * Shell metacharacters rejected in addition to Git's rules. Git itself accepts them, but
 * branch names are interpolated into shell commands (e.g. `git checkout -B "<name>"`), so
 * they are forbidden to prevent command breakage or injection.
 */
const FORBIDDEN_SHELL_CHARS = /["'`$;&|<>]/;

/** Whitespace or ASCII control characters (including DEL). */
const WHITESPACE_OR_CONTROL = /[\s\x00-\x1f\x7f]/;

/** Unresolved `{{...}}` placeholder fragments left after expansion. */
const UNRESOLVED_PLACEHOLDER = /\{\{|\}\}/;

/** Names that are syntactically allowed by ref rules but not usable as branch names. */
const RESERVED_BRANCH_NAMES = new Set(["@", "HEAD"]);

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/**
 * Returns true when `name` is a valid Git branch name, following the rules of
 * `git check-ref-format --branch` (subset sufficient for branch naming patterns).
 * Additionally rejects shell metacharacters (`" ' \` $ ; & | < >`) so that the name is
 * safe to embed inside a double-quoted shell argument.
 */
export function isValidGitBranchName(name: string): boolean {
  if (typeof name !== "string" || name.length === 0) return false;
  if (RESERVED_BRANCH_NAMES.has(name)) return false;
  if (WHITESPACE_OR_CONTROL.test(name)) return false;
  if (FORBIDDEN_REF_CHARS.test(name)) return false;
  if (FORBIDDEN_SHELL_CHARS.test(name)) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{")) return false;
  if (name.startsWith("/") || name.endsWith("/")) return false;
  if (name.startsWith("-")) return false;
  if (name.endsWith(".") || name.endsWith(".lock")) return false;
  for (const component of name.split("/")) {
    if (component.startsWith(".") || component.endsWith(".lock")) return false;
  }
  return true;
}

/**
 * Expands `{{ISSUE_NUMBER}}` in `pattern` with `issueNumber`.
 * Throws for non-positive, non-integer, or NaN issue numbers, and for patterns that do not
 * contain `{{ISSUE_NUMBER}}` exactly once (otherwise every Issue would map to the same
 * branch name).
 *
 * This function does not validate the resulting branch name; callers handling
 * user-supplied patterns must pass them through `normalizeBranchNamePattern` first.
 */
export function expandBranchNamePattern(pattern: string, issueNumber: number): string {
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
    throw new Error(`Invalid issue number for branch name pattern: ${String(issueNumber)}`);
  }
  if (countOccurrences(pattern, BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER) !== 1) {
    throw new Error(
      `Branch name pattern must contain ${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER} exactly once: ${pattern}`,
    );
  }
  return pattern.split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER).join(String(issueNumber));
}

/**
 * Returns true when `pattern` contains `{{ISSUE_NUMBER}}` exactly once, no other
 * unresolved `{{...}}` placeholder remains after expansion, and the expansion is a valid
 * Git branch name.
 */
export function isValidBranchNamePattern(pattern: string): boolean {
  if (typeof pattern !== "string") return false;
  if (countOccurrences(pattern, BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER) !== 1) return false;
  const expanded = expandBranchNamePattern(pattern, SAMPLE_ISSUE_NUMBER);
  if (UNRESOLVED_PLACEHOLDER.test(expanded)) return false;
  return isValidGitBranchName(expanded);
}

/**
 * Normalizes a user-supplied branch name pattern. Returns the trimmed value when valid;
 * otherwise (non-string, empty after trim, or invalid pattern) returns `fallback`.
 */
export function normalizeBranchNamePattern(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return fallback;
  return isValidBranchNamePattern(trimmed) ? trimmed : fallback;
}
