import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_REVISION_SUMMARY_CHARS,
  REVISION_SUMMARY_COMMENT_MARKER,
} from "../src/core/constants.ts";
import { createGitHubClient } from "../src/core/github-client.ts";
import {
  buildRevisionSummaryComment,
  sanitizeRevisionReplies,
  selectRevisionReplyTargetComments,
} from "../src/policies/risk-policy.ts";
import type { GitHubPullRequestReviewComment } from "../src/types/domain.ts";

function comment(
  id: number,
  reviewId: number | null,
  body: string,
  user: { login?: string; type?: string } = { login: "alice", type: "User" },
): GitHubPullRequestReviewComment {
  return { id, pull_request_review_id: reviewId, path: "src/a.ts", line: 1, body, user };
}

describe("selectRevisionReplyTargetComments", () => {
  it("returns only human comments belonging to the target review", () => {
    const comments = [comment(1, 10, "fix"), comment(2, 20, "other"), comment(3, 10, "and this")];
    const result = selectRevisionReplyTargetComments(comments, 10);
    assert.deepEqual(result.map((c) => c.id), [1, 3]);
  });

  it("excludes bot and empty-body comments", () => {
    const result = selectRevisionReplyTargetComments(
      [
        comment(1, 10, "ok"),
        comment(2, 10, "bot", { login: "someone", type: "Bot" }),
        comment(3, 10, "bot2", { login: "ci[bot]", type: "User" }),
        comment(4, 10, "   "),
      ],
      10,
    );
    assert.deepEqual(result.map((c) => c.id), [1]);
  });

  it("falls back to all human comments when none belong to the target review", () => {
    const result = selectRevisionReplyTargetComments(
      [comment(1, 20, "a"), comment(2, null, "b"), comment(3, 20, "x", { login: "x[bot]" })],
      10,
    );
    assert.deepEqual(result.map((c) => c.id), [1, 2]);
  });

  it("returns all human comments when no target review id is given", () => {
    const result = selectRevisionReplyTargetComments([comment(1, 20, "a"), comment(2, 30, "b")], null);
    assert.deepEqual(result.map((c) => c.id), [1, 2]);
  });
});

describe("sanitizeRevisionReplies", () => {
  it("drops unknown ids, blank replies, duplicates (first wins) and non-integer ids", () => {
    const result = sanitizeRevisionReplies(
      [
        { comment_id: 1, reply: " first " },
        { comment_id: 99, reply: "unknown" },
        { comment_id: 2, reply: "   " },
        { comment_id: 1, reply: "duplicate" },
        { comment_id: 2.5, reply: "float" },
        { comment_id: "3", reply: "string id" },
        { comment_id: 3, reply: "third" },
        null,
      ],
      [1, 2, 3],
    );
    assert.deepEqual(result, [{ comment_id: 1, reply: "first" }, { comment_id: 3, reply: "third" }]);
  });

  it("returns [] for undefined or non-array input", () => {
    assert.deepEqual(sanitizeRevisionReplies(undefined, [1]), []);
    assert.deepEqual(sanitizeRevisionReplies({ comment_id: 1, reply: "x" }, [1]), []);
    assert.deepEqual(sanitizeRevisionReplies("nope", [1]), []);
  });
});

describe("buildRevisionSummaryComment", () => {
  const base = {
    reviewerLogin: "alice",
    reviewUrl: "https://github.com/o/r/pull/1#pullrequestreview-10",
    iteration: 2,
    maxIterations: 3,
    commitSha: "abc1234def",
    changedFiles: ["src/a.ts", "tests/a.test.ts"],
  };

  it("includes marker, mention, review link, round, sha, summary and files", () => {
    const body = buildRevisionSummaryComment({ ...base, summary: "- fixed null check" });
    const expected = [REVISION_SUMMARY_COMMENT_MARKER, "@alice", base.reviewUrl, "Round 2/3", "abc1234def", "- fixed null check", "src/a.ts", "tests/a.test.ts"];
    for (const text of expected) assert.ok(body.includes(text), text);
  });

  it("uses a fallback text when summary is empty", () => {
    const body = buildRevisionSummaryComment({ ...base, summary: "  " });
    assert.ok(body.includes("（要約生成に失敗しました）"));
    assert.ok(body.includes("abc1234def"));
  });

  it("truncates to MAX_REVISION_SUMMARY_CHARS", () => {
    const body = buildRevisionSummaryComment({ ...base, summary: "x".repeat(MAX_REVISION_SUMMARY_CHARS * 2) });
    assert.ok(body.length <= MAX_REVISION_SUMMARY_CHARS);
    assert.ok(body.startsWith(REVISION_SUMMARY_COMMENT_MARKER));
  });
});

describe("github-client replyToPullRequestReviewComment", () => {
  it("POSTs { body } to /pulls/{n}/comments/{id}/replies", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response(JSON.stringify({ id: 555 }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    const gh = createGitHubClient("test-token", { fetchImpl, maxRetries: 0 });
    await gh.replyToPullRequestReviewComment("owner/repo", 7, 42, "対応しました");
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.endsWith("/repos/owner/repo/pulls/7/comments/42/replies"));
    assert.equal(calls[0].method, "POST");
    assert.deepEqual(calls[0].body, { body: "対応しました" });
  });
});
