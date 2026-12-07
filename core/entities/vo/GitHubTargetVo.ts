import { ValueObject } from "./ValueObject.ts";

const REPOSITORY_SLUG_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/;

/** Characters forbidden anywhere in a Git ref name (see `git check-ref-format`). */
const FORBIDDEN_REF_CHARS = /[~^:?*[\\]/;
/** Shell metacharacters rejected because branch names are interpolated into shell commands. */
const FORBIDDEN_SHELL_CHARS = /["'`$;&|<>]/;
/** Whitespace or ASCII control characters (including DEL). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ASCII control-character check for git ref validation
const WHITESPACE_OR_CONTROL = /[\s\x00-\x1f\x7f]/;
/** Names syntactically allowed by ref rules but not usable as branch names. */
const RESERVED_BRANCH_NAMES = new Set(["@", "HEAD"]);

function isPositiveInteger(value: number): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** `owner/repo` repository identifier. */
export class RepositorySlug extends ValueObject<string> {
  protected validator(value: string): boolean {
    if (typeof value !== "string") return false;
    const repo = value.split("/")[1] ?? "";
    return REPOSITORY_SLUG_PATTERN.test(value) && repo !== "." && repo !== "..";
  }
}

/** GitHub Issue number (positive integer). */
export class IssueNumber extends ValueObject<number> {
  protected validator(value: number): boolean {
    return isPositiveInteger(value);
  }
}

/** GitHub Pull Request number (positive integer). */
export class PullRequestNumber extends ValueObject<number> {
  protected validator(value: number): boolean {
    return isPositiveInteger(value);
  }
}

/**
 * Git branch name following `git check-ref-format --branch` rules, additionally rejecting
 * shell metacharacters (`" ' \` $ ; & | < >`).
 */
export class BranchName extends ValueObject<string> {
  protected validator(name: string): boolean {
    if (typeof name !== "string" || name.length === 0) return false;
    if (RESERVED_BRANCH_NAMES.has(name)) return false;
    if (WHITESPACE_OR_CONTROL.test(name)) return false;
    if (FORBIDDEN_REF_CHARS.test(name)) return false;
    if (FORBIDDEN_SHELL_CHARS.test(name)) return false;
    if (name.includes("..") || name.includes("//") || name.includes("@{"))
      return false;
    if (name.startsWith("/") || name.endsWith("/")) return false;
    if (name.startsWith("-")) return false;
    if (name.endsWith(".") || name.endsWith(".lock")) return false;
    for (const component of name.split("/")) {
      if (component.startsWith(".") || component.endsWith(".lock"))
        return false;
    }
    return true;
  }
}

/** GitHub label name (non-empty after trimming). */
export class LabelName extends ValueObject<string> {
  protected validator(value: string): boolean {
    return typeof value === "string" && value.trim().length > 0;
  }
}
