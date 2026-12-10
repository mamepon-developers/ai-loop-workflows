import { ValueObject } from "./ValueObject.ts";

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/;

/** Git commit SHA (40 hex digits, lowercase). */
export class CommitSha extends ValueObject<string> {
  /** Builds a CommitSha with the input lowercased; check `isValid()` afterwards. */
  static of(value: string): CommitSha {
    return new CommitSha(
      typeof value === "string" ? value.toLowerCase() : value,
    );
  }

  protected validator(value: string): boolean {
    return typeof value === "string" && COMMIT_SHA_PATTERN.test(value);
  }
}
