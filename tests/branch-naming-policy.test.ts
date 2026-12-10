import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AI_ISSUE_BRANCH_PREFIX,
  AI_PROJECT_BRANCH_PREFIX,
  BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER,
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
} from "../core/entities/constants/index.ts";
import {
  expandBranchNamePattern,
  isValidBranchNamePattern,
  isValidGitBranchName,
  normalizeBranchNamePattern,
} from "./helpers/di-policy-adapters.ts";

describe("branch naming constants", () => {
  it("defines placeholder and default patterns while keeping legacy prefixes", () => {
    assert.equal(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER, "{{ISSUE_NUMBER}}");
    assert.equal(
      DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
      "ai/project-{{ISSUE_NUMBER}}",
    );
    assert.equal(DEFAULT_ISSUE_BRANCH_PATTERN, "ai/issue-{{ISSUE_NUMBER}}");
    assert.equal(AI_ISSUE_BRANCH_PREFIX, "ai/issue-");
    assert.equal(AI_PROJECT_BRANCH_PREFIX, "ai/project-");
  });
});

describe("expandBranchNamePattern", () => {
  it("expands the default project pattern", () => {
    assert.equal(
      expandBranchNamePattern(DEFAULT_PROJECT_BASE_BRANCH_PATTERN, 71),
      "ai/project-71",
    );
  });

  it("expands the default issue pattern", () => {
    assert.equal(
      expandBranchNamePattern(DEFAULT_ISSUE_BRANCH_PATTERN, 5),
      "ai/issue-5",
    );
  });

  it("expands a custom pattern", () => {
    assert.equal(
      expandBranchNamePattern("feature/base-issue-{{ISSUE_NUMBER}}", 71),
      "feature/base-issue-71",
    );
  });

  it("throws for invalid issue numbers", () => {
    for (const n of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () => expandBranchNamePattern(DEFAULT_ISSUE_BRANCH_PATTERN, n),
        /Invalid issue number/,
      );
    }
  });

  it("throws when the pattern does not contain the placeholder exactly once", () => {
    for (const pattern of [
      "feature/fixed",
      "a-{{ISSUE_NUMBER}}-{{ISSUE_NUMBER}}",
    ]) {
      assert.throws(
        () => expandBranchNamePattern(pattern, 71),
        /exactly once/,
        pattern,
      );
    }
  });
});

describe("isValidGitBranchName", () => {
  it("accepts typical branch names", () => {
    for (const name of [
      "main",
      "ai/project-71",
      "feature/base-issue-71",
      "release/v1.2.3",
    ]) {
      assert.equal(isValidGitBranchName(name), true, name);
    }
  });

  it("rejects invalid branch names", () => {
    const invalid = [
      "",
      "has space",
      "tab\tname",
      "ctrl\x01name",
      "del\x7fname",
      "a..b",
      "a//b",
      "/leading",
      "trailing/",
      "name.lock",
      "name.",
      "a~b",
      "a^b",
      "a:b",
      "a?b",
      "a*b",
      "a[b",
      "a\\b",
      "a@{b",
    ];
    for (const name of invalid) {
      assert.equal(isValidGitBranchName(name), false, JSON.stringify(name));
    }
  });

  it("引数インジェクション・コマンドインジェクション用の文字列を拒否する", () => {
    for (const name of [
      "-x",
      "--upload-pack=touch /tmp/pwn",
      "--upload-pack=evil",
      "-fmain",
      "a;rm -rf /",
      "a; rm -rf /",
      "$(id)",
      "a$(id)",
      "`id`",
      "a`id`b",
      "a\nb",
      "a\rb",
      "a\x00b",
      "a b",
      "a\tb",
    ]) {
      assert.equal(isValidGitBranchName(name), false, JSON.stringify(name));
    }
  });

  it("rejects reserved names and shell metacharacters", () => {
    for (const name of [
      "@",
      "HEAD",
      'a"b',
      "a'b",
      "a`b",
      "a$b",
      "a$(id)",
      "a;b",
      "a&b",
      "a|b",
      "a<b",
      "a>b",
    ]) {
      assert.equal(isValidGitBranchName(name), false, JSON.stringify(name));
    }
  });
});

describe("isValidBranchNamePattern", () => {
  it("accepts patterns with exactly one placeholder and a valid expansion", () => {
    assert.equal(
      isValidBranchNamePattern(DEFAULT_PROJECT_BASE_BRANCH_PATTERN),
      true,
    );
    assert.equal(isValidBranchNamePattern(DEFAULT_ISSUE_BRANCH_PATTERN), true);
    assert.equal(
      isValidBranchNamePattern("feature/base-issue-{{ISSUE_NUMBER}}"),
      true,
    );
  });

  it("rejects patterns without or with multiple placeholders", () => {
    assert.equal(isValidBranchNamePattern("feature/base"), false);
    assert.equal(
      isValidBranchNamePattern("a-{{ISSUE_NUMBER}}-{{ISSUE_NUMBER}}"),
      false,
    );
  });

  it("rejects patterns whose expansion is not a valid branch name", () => {
    for (const pattern of [
      "feature/..{{ISSUE_NUMBER}}",
      "feature base-{{ISSUE_NUMBER}}",
      "feature//{{ISSUE_NUMBER}}",
      "{{ISSUE_NUMBER}}/",
    ]) {
      assert.equal(isValidBranchNamePattern(pattern), false, pattern);
    }
  });

  it("rejects patterns with unsupported placeholders or shell metacharacters", () => {
    for (const pattern of [
      "feature/{{PROJECT}}/issue-{{ISSUE_NUMBER}}",
      "feature/{{ISSUE_NUMBER}}}}",
      "feature/{{{{ISSUE_NUMBER}}",
      'feature/"{{ISSUE_NUMBER}}',
      "feature/$(id)-{{ISSUE_NUMBER}}",
    ]) {
      assert.equal(isValidBranchNamePattern(pattern), false, pattern);
      assert.equal(
        normalizeBranchNamePattern(pattern, DEFAULT_ISSUE_BRANCH_PATTERN),
        DEFAULT_ISSUE_BRANCH_PATTERN,
      );
    }
  });
});

describe("normalizeBranchNamePattern", () => {
  const fallback = DEFAULT_PROJECT_BASE_BRANCH_PATTERN;

  it("returns trimmed value for valid patterns", () => {
    assert.equal(
      normalizeBranchNamePattern(
        "  feature/base-issue-{{ISSUE_NUMBER}}  ",
        fallback,
      ),
      "feature/base-issue-{{ISSUE_NUMBER}}",
    );
  });

  it("returns fallback for non-string, empty, or invalid input", () => {
    for (const raw of [
      undefined,
      null,
      42,
      {},
      "",
      "   ",
      "no-placeholder",
      "a..{{ISSUE_NUMBER}}",
      "a b{{ISSUE_NUMBER}}",
      "x//{{ISSUE_NUMBER}}",
      "x-{{ISSUE_NUMBER}}/",
    ]) {
      assert.equal(
        normalizeBranchNamePattern(raw, fallback),
        fallback,
        JSON.stringify(raw),
      );
    }
  });
});
