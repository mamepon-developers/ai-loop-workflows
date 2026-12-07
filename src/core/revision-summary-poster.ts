import { runClaudeJson } from "./claude-runner.ts";
import { CLAUDE_MAX_TURNS, CLAUDE_TOOLS_JUDGE, MAX_PROMPT_DIFF_CHARS } from "./constants.ts";
import type { GitHubClient } from "./github-client.ts";
import { shCapture } from "./shell-runner.ts";
import { renderPrompt } from "./template-engine.ts";
import {
  buildRevisionSummaryComment,
  sanitizeRevisionReplies,
  selectRevisionReplyTargetComments,
} from "../policies/risk-policy.ts";
import type {
  AiLoopConfig,
  GitHubPullRequestReview,
  GitHubPullRequestReviewComment,
  RevisionSummaryOutput,
} from "../types/domain.ts";

export interface PostRevisionSummaryParams {
  gh: Pick<GitHubClient, "commentIssue" | "replyToPullRequestReviewComment">;
  repo: string;
  prNumber: number;
  config: Pick<AiLoopConfig, "language" | "anthropic">;
  targetReview?: GitHubPullRequestReview | null;
  /** Fallback review id for picking reply targets when `targetReview` is unknown. */
  targetReviewId?: number | null;
  inlineComments: GitHubPullRequestReviewComment[];
  reviewFeedbackMarkdown: string;
  iteration: number;
  maxIterations: number;
  resumedFromWait?: boolean;
  logPrefix?: string;
  /** Test injection points (default: real shell / Claude runners). */
  deps?: {
    shCapture?: (command: string) => string;
    runClaudeJson?: (prompt: string) => Promise<RevisionSummaryOutput>;
  };
}

/**
 * Best-effort: posts a revision summary comment on the PR (for the HEAD commit) and
 * threaded replies to each targeted inline review comment. Never throws (failures only warn).
 */
export async function postRevisionSummary(p: PostRevisionSummaryParams): Promise<void> {
  const { gh, repo, prNumber, config, targetReview, iteration, maxIterations } = p;
  const log = p.logPrefix ?? "[revision-summary]";
  const capture = p.deps?.shCapture ?? ((cmd: string) => shCapture(cmd));
  const judge =
    p.deps?.runClaudeJson ??
    ((prompt: string) =>
      runClaudeJson<RevisionSummaryOutput>({
        prompt,
        allowedTools: CLAUDE_TOOLS_JUDGE,
        maxTurns: CLAUDE_MAX_TURNS.REVISION_SUMMARIZER,
        oidcConfig: config.anthropic.oidc,
      }));
  try {
    const commitSha = capture("git rev-parse HEAD").trim();
    const changedFiles = capture("git diff --name-only HEAD~1 HEAD")
      .split("\n")
      .map((f) => f.trim())
      .filter(Boolean);
    const replyTargets = selectRevisionReplyTargetComments(
      p.inlineComments,
      targetReview?.id ?? p.targetReviewId,
    );

    let output: RevisionSummaryOutput = {};
    try {
      const summaryPrompt = renderPrompt("revision-summarizer.md", {
        PR_NUMBER: prNumber,
        ITERATION: iteration,
        MAX_ITERATIONS: maxIterations,
        REVIEW_FEEDBACK_MARKDOWN: p.reviewFeedbackMarkdown || "(指摘本文なし)",
        REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
          replyTargets.map((c) => ({ id: c.id, path: c.path, line: c.line ?? c.original_line, body: c.body })),
          null,
          2,
        ),
        REVISION_DIFF: capture("git diff HEAD~1 HEAD").slice(0, MAX_PROMPT_DIFF_CHARS),
        OUTPUT_LANGUAGE: config.language,
      });
      output = (await judge(summaryPrompt)) ?? {};
    } catch (err) {
      console.warn(`${log} Revision summary generation failed; posting fallback:`, err);
    }

    await gh.commentIssue(
      repo,
      prNumber,
      buildRevisionSummaryComment({
        reviewerLogin: targetReview?.user?.login,
        reviewUrl: targetReview?.html_url,
        iteration,
        maxIterations,
        commitSha,
        summary: typeof output.summary === "string" ? output.summary : "",
        changedFiles,
        resumedFromWait: p.resumedFromWait,
      }),
    );

    const ids = replyTargets.map((c) => c.id);
    for (const { comment_id: id, reply } of sanitizeRevisionReplies(output.replies, ids)) {
      // Replies to replies are unsupported by GitHub; thread onto the root comment instead.
      const rootId = replyTargets.find((c) => c.id === id)?.in_reply_to_id ?? id;
      await gh
        .replyToPullRequestReviewComment(repo, prNumber, rootId, reply)
        .catch((err) => console.warn(`${log} Failed to reply to comment ${id}:`, err));
    }
  } catch (err) {
    console.warn(`${log} Failed to post revision summary (ignored):`, err);
  }
}
