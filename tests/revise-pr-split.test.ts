import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  PatchArtifactDto,
  RevisePrPrepareDto,
} from "../core/entities/dto/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  DisplayLocale,
  IssueNumber,
  ItemStateVo,
  PositiveIntVo,
  PullRequestNumber,
  RepositorySlug,
  RevisePrPrepareOutcomeVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { RevisePrHandler } from "../src/handler/implement/RevisePrHandler.ts";

const A = "a".repeat(40);
const patch: PatchArtifactDto = {
  baseSha: CommitSha.of(A),
  patch: new TextVo("diff"),
  changedFiles: [new TextVo("src/a.ts")],
  modeChanges: [],
};
const prepared: RevisePrPrepareDto = {
  outcome: RevisePrPrepareOutcomeVo.Ready,
  iteration: new CountVo(1),
  maxIterations: new CountVo(3),
  feedbackMarkdown: new TextVo("fb"),
  expectedRemote: CommitSha.of(A),
  contextJson: new TextVo("{}"),
};

function build(opts: { pushFails?: boolean; protectedHit?: boolean } = {}) {
  const calls: string[] = [];
  const pub = {
    applyVerified: () => {
      calls.push("applyVerified");
      return CommitSha.of("c".repeat(40));
    },
    push: (_b: unknown, remote: CommitSha | null) => {
      calls.push(`push:${remote?.getValue()}`);
      if (opts.pushFails) throw new Error("stale info");
    },
  };
  const git = {
    checkoutBranch: () => calls.push("checkout"),
    headSha: () => CommitSha.of(A),
    hasUncommittedChanges: () => true,
    exportPatch: () => {
      calls.push("exportPatch");
      return patch;
    },
  };
  const shell = {
    setupPackageManager: () => {},
    runQualityGates: () => calls.push("gates"),
  };
  const prMerge = {
    findProtectedPathChanges: () => (opts.protectedHit ? [".github/x"] : []),
    selectRevisionReplyTargetComments: () => [],
    buildRevisionSummaryComment: () => "s",
    sanitizeRevisionReplies: () => [],
    evaluateReviewRevision: () => ({
      shouldRevise: true,
      iteration: 1,
      maxIterations: 3,
      feedbackMarkdown: "fb",
    }),
  };
  const waits: string[] = [];
  const kanban = {
    syncIssueLabels: async () => {},
  };
  const issue = {
    postWaitComment: async (_r: unknown, _n: unknown, reason: string) => {
      waits.push(reason);
    },
    postComment: async () => {},
  };
  const prPresenter = {
    setAutoReleaseGateLabel: async () => {},
    clearAutoReleaseGateLabels: async () => {},
    postComment: async () => {},
    replyToReviewComment: async () => {},
    requestReviewers: async () => {},
  };
  const claude = {
    runAgent: async () => {
      calls.push("runAgent");
    },
    runJson: async () => ({}),
  };
  const h = new RevisePrHandler(
    { buildPromptRepoConfigJson: () => "{}" } as never,
    prMerge as never,
    {
      isBotLogin: () => false,
      formatHumanIssueComments: () => "",
    } as never,
    claude as never,
    issue as never,
    prPresenter as never,
    kanban as never,
    shell as never,
    {
      ...git,
      diffAgainst: () => "",
      changedFilesInLastCommit: () => [],
      diffLastCommit: () => "",
    } as never,
    pub as never,
  );
  return { h, calls, waits };
}

const ctx = (linked: boolean) =>
  ({
    pullRequest: {
      repository: new RepositorySlug("o/r"),
      pullRequestNumber: new PullRequestNumber(5),
      headBranch: new BranchName("feature/issue-1"),
      baseBranch: new BranchName("main"),
      labels: [],
      title: new TextVo("t"),
      body: new BodyVo(""),
    },
    prState: ItemStateVo.Open,
    linkedIssue: linked
      ? {
          issueNumber: new IssueNumber(1),
          labels: [],
          title: new TextVo(""),
          body: new BodyVo(""),
          state: ItemStateVo.Open,
        }
      : null,
    config: {
      locale: DisplayLocale.Ja,
      packageManager: new TextVo("pnpm"),
      guardrails: {
        protectedGlobs: [new TextVo(".github/**")],
        maxReviewIterations: new PositiveIntVo(3),
      },
      commands: {
        lint: new TextVo(""),
        typecheck: new TextVo(""),
        build: new TextVo(""),
        test: new TextVo(""),
      },
      anthropic: { oidc: { toPlain: () => ({}) } },
      reviewers: [],
      language: new TextVo("Japanese"),
    },
    reviews: [],
    inlineComments: [],
  }) as never;

describe("RevisePrHandler prepare / think / apply", () => {
  it("think は commit / push を行わずパッチを返す", async () => {
    const { h, calls } = build();
    const res = await h.think(ctx(false), prepared);
    assert.equal(res.success, true);
    assert.ok(calls.includes("exportPatch"));
    assert.ok(
      !calls.some((c) => c.startsWith("push") || c === "applyVerified"),
    );
  });
  it("apply は expectedRemote を渡して push する", async () => {
    const { h, calls } = build();
    const res = await h.apply(ctx(false), prepared, patch);
    assert.equal(res.success, true);
    assert.ok(calls.includes(`push:${A}`));
  });
  it("apply は push 拒否（expectedRemote 不一致）時に fail し Wait 通知する", async () => {
    const { h, waits } = build({ pushFails: true });
    const res = await h.apply(ctx(true), prepared, patch);
    assert.equal(res.success, false);
    assert.equal(waits.length, 1);
  });
  it("apply は保護パス変更を commit 前に拒否する", async () => {
    const { h, calls } = build({ protectedHit: true });
    const res = await h.apply(ctx(false), prepared, patch);
    assert.equal(res.success, false);
    assert.ok(!calls.includes("applyVerified"));
  });
});
