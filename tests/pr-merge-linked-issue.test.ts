import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LINKED_ISSUE_REFERENCE_PATTERN } from "../core/entities/constants/index.ts";
import {
  ensureLinkedIssueReference,
  extractLinkedIssueNumber,
} from "./helpers/di-policy-adapters.ts";

describe("extractLinkedIssueNumber (linked issue reference boundaries)", () => {
  it("recognizes all nine GitHub closing keywords case-insensitively", () => {
    const cases: readonly [string, number][] = [
      ["close #1", 1],
      ["Closes #2", 2],
      ["closed #3", 3],
      ["FIX #4", 4],
      ["fixes #5", 5],
      ["Fixed #6", 6],
      ["resolve #7", 7],
      ["Resolves #8", 8],
      ["RESOLVED #9", 9],
    ];
    for (const [text, expected] of cases)
      assert.equal(extractLinkedIssueNumber(text), expected, text);
  });

  it("keeps backward compatibility with Refs / Issue", () => {
    assert.equal(extractLinkedIssueNumber("Refs #10"), 10);
    assert.equal(extractLinkedIssueNumber("Issue #11"), 11);
  });

  it("accepts a colon right after the keyword", () => {
    assert.equal(extractLinkedIssueNumber("Closes: #12"), 12);
  });

  it("requires word boundaries around the keyword", () => {
    assert.equal(extractLinkedIssueNumber("Enclosed #13"), null);
    assert.equal(extractLinkedIssueNumber("prefixes #14"), null);
  });

  it("requires whitespace between the keyword and #", () => {
    assert.equal(extractLinkedIssueNumber("Closes#15"), null);
  });

  it("rejects numbers followed by word characters", () => {
    assert.equal(extractLinkedIssueNumber("Closes #16abc"), null);
  });

  it("rejects issue number 0 and numbers beyond the safe integer range", () => {
    assert.equal(extractLinkedIssueNumber("Closes #0"), null);
    assert.equal(
      extractLinkedIssueNumber("Closes #99999999999999999999"),
      null,
    );
  });

  it("falls back to the next valid reference when the first is invalid", () => {
    assert.equal(extractLinkedIssueNumber("Closes #0\nFixes #17"), 17);
  });

  it("returns the first valid reference when several exist", () => {
    assert.equal(extractLinkedIssueNumber("Fixed #18\nRefs #19"), 18);
  });

  it("returns null for null / undefined / empty input", () => {
    assert.equal(extractLinkedIssueNumber(null), null);
    assert.equal(extractLinkedIssueNumber(undefined), null);
    assert.equal(extractLinkedIssueNumber(""), null);
  });

  it("does not carry lastIndex state across repeated calls", () => {
    for (let i = 0; i < 3; i++)
      assert.equal(extractLinkedIssueNumber("Closes #20"), 20);
    assert.equal(LINKED_ISSUE_REFERENCE_PATTERN.lastIndex, 0);
  });
});

describe("ensureLinkedIssueReference stays aligned with extractLinkedIssueNumber", () => {
  it("prepends the target reference when another closing keyword comes first", () => {
    const out = ensureLinkedIssueReference("Close #5\nRefs #72", 72, "Refs");
    assert.equal(out, "Refs #72\n\nClose #5\nRefs #72");
    assert.equal(extractLinkedIssueNumber(out), 72);
  });

  it("recognizes newly supported keywords and returns the body unchanged", () => {
    assert.equal(
      ensureLinkedIssueReference("Resolved #72", 72, "Refs"),
      "Resolved #72",
    );
    assert.equal(
      ensureLinkedIssueReference("Closes: #72", 72, "Refs"),
      "Closes: #72",
    );
  });
});
