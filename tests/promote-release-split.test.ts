import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  PatchArtifactDto,
  PromoteReleasePrepareDto,
} from "../core/entities/dto/index.ts";
import {
  AdvanceParentProjectActionVo,
  BodyVo,
  BranchName,
  CommitSha,
  DisplayLocale,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  MergeConflictActionVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { PromoteReleaseHandler } from "../src/handler/implement/PromoteReleaseHandler.ts";

const dataOf = <T>(r: { success: boolean; data?: T }) => r.data;
const A = "a".repeat(40);
const B = "b".repeat(40);
const patch: PatchArtifactDto = {
  baseSha: CommitSha.of(B),
  patch: new TextVo("diff"),
  changedFiles: [new TextVo("src/a.ts")],
  modeChanges: [],
};
const prepared = (
  over: Partial<PromoteReleasePrepareDto> = {},
): PromoteReleasePrepareDto => ({
  outcome: PromoteReleasePrepareOutcomeVo.Ready,
  directMergeError: new TextVo(""),
  rebaseClean: new FlagVo(false),
  conflictedFiles: [new TextVo("src/a.ts")],
  baseSha: CommitSha.of(B),
  expectedRemote: CommitSha.of(A),
  result: null,
  contextJson: new TextVo("{}"),
  ...over,
});

function build(
  opts: {
    rebaseFails?: boolean;
    markers?: boolean;
    gatesFail?: boolean;
    allow?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const waits: string[] = [];
  const shell = {
    run: (cmd: string) => {
      calls.push(`run:${cmd}`);
      if (opts.rebaseFails && cmd.startsWith("git rebase 'origin"))
        throw new Error("conflict");
    },
    capture: () => B,
    setupPackageManager: () => {},
    runQualityGates: () => {
      calls.push("gates");
      if (opts.gatesFail) throw new Error("gate failed");
    },
  };
  const workspace = {
    checkoutBranch: () => calls.push("checkout"),
    headSha: () => CommitSha.of(A),
    conflictedFiles: () => ["src/a.ts"],
    exportPatch: () => {
      calls.push("exportPatch");
      return patch;
    },
    numstatAgainst: () => "",
    diffAgainst: () => "",
  };
  const publisher = {
    applyVerified: () => {
      calls.push("applyVerified");
      return CommitSha.of("c".repeat(40));
    },
    push: (_b: unknown, remote: CommitSha | null) =>
      calls.push(`push:${remote?.getValue()}`),
    rebaseOnto: () => {
      calls.push("rebaseOnto");
      return { rebased: new FlagVo(true) };
    },
  };
  const h = new PromoteReleaseHandler(
    { buildPromptRepoConfigJson: () => "{}" } as never,
    {
      evaluateReleasePromotion: () => ({
        shouldPromote: new FlagVo(true),
        escalateToWait: new FlagVo(false),
        reason: new TextVo(""),
      }),
      evaluateMergeConflictAction: () => ({
        action: MergeConflictActionVo.RebaseAndMerge,
        reason: new TextVo("Rebase required."),
      }),
      canAttemptAiConflictResolution: () =>
        opts.allow === false
          ? { allowed: false, reason: "no" }
          : { allowed: true },
      hasUnresolvedConflictMarkers: () => Boolean(opts.markers),
      shouldExplicitlyCloseLinkedIssueAfterMerge: () => false,
    } as never,
    {
      evaluate: () => ({ passed: new FlagVo(true), violations: [] }),
    } as never,
    { hasConfiguredAuth: () => true } as never,
    {
      runAgent: async () => {
        calls.push("runAgent");
      },
    } as never,
    {
      postWaitComment: async (_r: unknown, _n: unknown, reason: string) => {
        waits.push(reason);
      },
      postComment: async () => {},
      closeIssue: async () => {},
    } as never,
    {
      setAutoReleaseGateLabel: async () => {},
      squashMerge: async () => {
        calls.push("squashMerge");
      },
    } as never,
    { syncIssueLabels: async () => {} } as never,
    {
      handle: async () => ({
        success: true,
        data: {
          action: AdvanceParentProjectActionVo.NoParent,
          integrationPrNumber: null,
        },
      }),
    } as never,
    shell as never,
    workspace as never,
    publisher as never,
  );
  return { h, calls, waits };
}

const ctx = {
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
  linkedIssue: {
    issueNumber: new IssueNumber(1),
    labels: [],
    title: new TextVo(""),
    body: new BodyVo(""),
    state: ItemStateVo.Open,
  },
  config: {
    locale: DisplayLocale.Ja,
    packageManager: new TextVo("pnpm"),
    aiLabel: new LabelName("AI"),
    guardrails: {
      protectedGlobs: [],
      autoRebaseOnConflict: new FlagVo(true),
    },
    commands: {},
    anthropic: { oidc: { toPlain: () => ({}) } },
    language: new TextVo("Japanese"),
  },
  defaultBranch: new BranchName("main"),
  mergeable: false,
  readWorkspaceFile: () => "",
} as never;

describe("PromoteReleaseHandler prepare / think / apply", () => {
  it("prepare は競合を検出し ready で返す（push / merge はしない）", async () => {
    const { h, calls } = build({ rebaseFails: true });
    const res = await h.prepare(ctx);
    assert.equal(dataOf(res)?.outcome.getValue(), "ready");
    assert.equal(dataOf(res)?.rebaseClean.getValue(), false);
    assert.deepEqual(
      dataOf(res)?.conflictedFiles.map((f) => f.getValue()),
      ["src/a.ts"],
    );
    assert.ok(!calls.some((c) => c.startsWith("push") || c === "squashMerge"));
  });
  it("think は push / rebase 完了 / merge を行わずパッチを返す", async () => {
    const { h, calls } = build();
    const res = await h.think(ctx, prepared());
    assert.equal(res.success, true);
    assert.equal(dataOf(res), patch);
    assert.ok(calls.includes("runAgent"));
    assert.ok(
      !calls.some(
        (c) =>
          c.startsWith("push") ||
          c === "squashMerge" ||
          c === "rebaseOnto" ||
          c.includes("rebase --continue"),
      ),
    );
  });
  it("think は競合なしなら Claude を呼ばず null を返す", async () => {
    const { h, calls } = build();
    const res = await h.think(ctx, prepared({ rebaseClean: new FlagVo(true) }));
    assert.equal(dataOf(res), null);
    assert.ok(!calls.includes("runAgent"));
  });
  it("think は競合マーカー残存で fail し push しない", async () => {
    const { h, calls, waits } = build({ markers: true });
    const res = await h.think(ctx, prepared());
    assert.equal(res.success, false);
    assert.equal(waits.length, 1);
    assert.ok(!calls.includes("exportPatch"));
  });
  it("apply は expectedRemote 付きで push して merge する", async () => {
    const { h, calls } = build();
    const res = await h.apply(ctx, prepared(), patch);
    assert.equal(dataOf(res)?.outcome.getValue(), "merged");
    assert.equal(dataOf(res)?.rebased.getValue(), true);
    assert.ok(calls.includes(`push:${A}`));
    assert.ok(calls.includes("squashMerge"));
  });
  it("apply は品質ゲート fail 時に push / merge を行わない", async () => {
    const { h, calls, waits } = build({ gatesFail: true });
    const res = await h.apply(ctx, prepared(), patch);
    assert.equal(res.success, false);
    assert.equal(waits.length, 1);
    assert.ok(!calls.some((c) => c.startsWith("push") || c === "squashMerge"));
  });
  it("apply は競合解消パッチ欠落時に push / merge を行わない", async () => {
    const { h, calls } = build();
    const res = await h.apply(ctx, prepared(), null);
    assert.equal(res.success, false);
    assert.ok(!calls.some((c) => c.startsWith("push") || c === "squashMerge"));
  });
  it("handle（互換パス）は競合解消後に merged を返す", async () => {
    const { h } = build({ rebaseFails: true });
    const res = await h.handle(ctx);
    assert.equal(dataOf(res)?.outcome.getValue(), "merged");
    assert.equal(dataOf(res)?.rebased.getValue(), true);
  });
  it("handle（互換パス）は AI 解消不可なら escalated_wait を返す", async () => {
    const { h } = build({ rebaseFails: true, allow: false });
    const res = await h.handle(ctx);
    assert.equal(dataOf(res)?.outcome.getValue(), "escalated_wait");
  });
});
