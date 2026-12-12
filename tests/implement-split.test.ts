import "reflect-metadata";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  type IssueContextDto,
  type KanbanLabelSyncRequestDto,
  type PatchArtifactDto,
  parseThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
} from "../core/entities/dto/index.ts";
import {
  resolveImplementArtifactPaths,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  ThinkResultStatusVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildApplyContainer, buildThinkContainer } from "../src/di.config.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
  IImplementThinkHandler,
  ImplementContextDto,
} from "../src/handler/interfaces/IImplementHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";

const BASE_SHA = "a".repeat(40);
const COMMIT_SHA = "c".repeat(40);
const VALID_PATCH =
  "diff --git a/src/foo.ts b/src/foo.ts\nindex 1111111..2222222 100644\n--- a/src/foo.ts\n+++ b/src/foo.ts\n@@ -1 +1,2 @@\n export const x = 1;\n+export const y = 2;\n";

function buildHarness(opts?: { patchText?: string; changedFiles?: string[] }) {
  const c = buildApplyContainer({});
  const log = {
    shell: [] as string[],
    claude: [] as string[],
    githubWrites: [] as string[],
    git: [] as string[],
    prComments: [] as string[],
    prGateLabels: [] as boolean[],
  };
  const artifact: PatchArtifactDto = {
    baseSha: CommitSha.of(BASE_SHA),
    patch: new TextVo(opts?.patchText ?? VALID_PATCH),
    changedFiles: (opts?.changedFiles ?? ["src/foo.ts"]).map(
      (f) => new TextVo(f),
    ),
    modeChanges: [],
  };
  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: (cmd) => {
        log.shell.push(`run:${cmd}`);
      },
      captureFn: (cmd) => {
        log.shell.push(`cap:${cmd}`);
        return "";
      },
    }),
  );
  c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runAgent: async (req) => {
      log.claude.push(`agent:${req.promptFileName}`);
    },
    runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
      log.claude.push(`json:${req.promptFileName}`);
      return { verified_indices: [0], unmet_required_indices: [] } as T;
    },
  });
  c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
    checkoutBranch: (_b, w, from) => {
      log.git.push(`checkout:${w.getValue()}:${from}`);
    },
    diffAgainst: () => VALID_PATCH,
    changedFiles: () => artifact.changedFiles.map((f) => f.getValue()),
    fetchBase: () => {},
    diffLastCommit: () => VALID_PATCH,
    changedFilesInLastCommit: () =>
      artifact.changedFiles.map((f) => f.getValue()),
    numstatAgainst: () => "1\t0\tsrc/foo.ts",
    conflictedFiles: () => [],
    hasUncommittedChanges: () => true,
    headSha: () => CommitSha.of(BASE_SHA),
    exportPatch: () => {
      log.git.push("exportPatch");
      return artifact;
    },
  });
  c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
    applyVerified: () => {
      log.git.push("applyVerified");
      return CommitSha.of(COMMIT_SHA);
    },
    push: (branch, expected) => {
      log.git.push(`push:${branch.getValue()}:${expected?.getValue() ?? "-"}`);
    },
    rebaseOnto: () => {
      throw new Error("unexpected rebaseOnto");
    },
  });
  c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
      log.githubWrites.push(`kanban:${req.status?.getValue() ?? "-"}`);
    },
    syncIssueKanban: async () => ({ projectItemId: "P1" }),
  } as unknown as IKanbanPresenter);
  c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
    extractUncheckedChecklist: () => [
      {
        index: new CountVo(0),
        text: new TextVo("AC1"),
        details: new TextVo(""),
      },
    ],
    applyVerifiedChecklist: (md: string) => md.replace("[ ]", "[x]"),
    upsertPullRequestSection: (md: string, url: string) => `${md}\nPR: ${url}`,
    updateIssueBody: async () => {
      log.githubWrites.push("issue:updateBody");
    },
    postWaitComment: async () => {
      log.githubWrites.push("issue:postWait");
    },
    postComment: async () => {
      log.githubWrites.push("issue:postComment");
    },
  } as unknown as IIssuePresenter);
  c.rebind<IPullRequestPresenter>(
    DI_TYPES.PullRequestPresenter,
  ).toConstantValue({
    clearAutoReleaseGateLabels: async () => {
      log.githubWrites.push("pr:clearGate");
    },
    setAutoReleaseGateLabel: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      eligible: boolean,
    ) => {
      log.githubWrites.push(`pr:gate:${eligible}`);
      log.prGateLabels.push(eligible);
    },
    postComment: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      body: string,
    ) => {
      log.githubWrites.push("pr:comment");
      log.prComments.push(body);
    },
    renderIssuePr: () => ({
      title: new TitleVo("feat: #471"),
      body: new BodyVo("Refs #471"),
    }),
    createOrUpdatePullRequest: async () => {
      log.githubWrites.push("pr:upsert");
      return {
        created: new FlagVo(true),
        pullRequest: {
          pullRequestNumber: new PullRequestNumber(700),
          htmlUrl: new TextVo("https://github.com/o/r/pull/700"),
        },
        conflictReason: null,
      };
    },
    addLabels: async () => {
      log.githubWrites.push("pr:addLabels");
    },
    requestReviewers: async () => {
      log.githubWrites.push("pr:reviewers");
    },
    replyToReviewComment: async () => {},
    pushBranch: () => {
      log.git.push("legacyPushBranch");
    },
  } as unknown as IPullRequestPresenter);

  const repo = new RepositorySlug("mamepon-developers/toheros");
  const config = c
    .get<IConfigLogic>(DI_TYPES.ConfigLogic)
    .normalizeConfig({ reviewers: ["alice"] });
  const issue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(471),
    state: ItemStateVo.Open,
    title: new TextVo("Split ImplementHandler"),
    body: new BodyVo("- [ ] AC1"),
    labels: [
      new LabelName("AI"),
      new LabelName("impact:low"),
      new LabelName("severity:low"),
      new LabelName("status:ready"),
    ],
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
  const makeCtx = (artifactDir?: string): ImplementContextDto => ({
    issue,
    config,
    defaultBranch: new BranchName("develop"),
    artifactDir,
  });
  return {
    c,
    log,
    artifact,
    makeCtx,
    handler: c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
    thinkOnly: c.get<IImplementThinkHandler>(DI_TYPES.ImplementThinkHandler),
    applyOnly: c.get<IImplementApplyHandler>(DI_TYPES.ImplementApplyHandler),
  };
}

describe("ImplementHandler prepare / think / apply split (#471)", () => {
  it("think は GitHub 書き込み・commit・push を行わず PatchArtifactDto と結果 JSON のみを出力する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "impl-split-"));
    try {
      const h = buildHarness();
      const ctx = h.makeCtx(dir);
      const prep = await h.handler.prepare(ctx);
      assert.ok(prep.success && prep.data);
      assert.equal(prep.data.outcome.getValue(), "ready");

      h.log.githubWrites.length = 0;
      h.log.git.length = 0;
      const thought = await h.thinkOnly.think(ctx, prep.data);
      assert.ok(thought.success && thought.data);

      assert.deepEqual(h.log.githubWrites, []);
      assert.deepEqual(h.log.git, ["exportPatch"]);
      assert.equal(thought.data.artifact.baseSha.getValue(), BASE_SHA);
      assert.equal(
        parseThinkResult(JSON.parse(thought.data.resultJson.getValue()))
          .success,
        true,
      );

      const paths = resolveImplementArtifactPaths(dir);
      assert.ok(existsSync(paths.contextPath));
      assert.ok(existsSync(paths.patchPath));
      assert.ok(existsSync(paths.thinkResultPath));
      assert.equal(
        parseThinkResult(
          JSON.parse(readFileSync(paths.thinkResultPath, "utf8")),
        ).success,
        true,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("apply は shell / Claude を一切実行せず、検証済みパッチを commit・push して PR を更新する", async () => {
    const h = buildHarness();
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const thought = await h.handler.think(ctx, prep.data);
    assert.ok(thought.success && thought.data);

    h.log.shell.length = 0;
    h.log.claude.length = 0;
    h.log.git.length = 0;
    const applied = await h.applyOnly.apply(ctx, prep.data, thought.data);
    assert.equal(
      applied.success && applied.data?.outcome.getValue(),
      "implemented",
    );
    assert.deepEqual(h.log.shell, []);
    assert.deepEqual(h.log.claude, []);
    assert.ok(h.log.git.includes("applyVerified"));
    assert.ok(h.log.git.some((g) => g.startsWith("push:ai/issue-471:")));
  });

  it("apply は PatchVerificationLogic の fail 時に commit / push を行わず PR コメント・ラベルと Wait で通知する", async () => {
    const h = buildHarness({
      patchText:
        "diff --git a/.github/workflows/evil.yml b/.github/workflows/evil.yml\n--- a/.github/workflows/evil.yml\n+++ b/.github/workflows/evil.yml\n@@ -1 +1 @@\n-a\n+b\n",
      changedFiles: [".github/workflows/evil.yml"],
    });
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const res = await h.applyOnly.apply(
      ctx,
      { ...prep.data, pullRequestNumber: new PullRequestNumber(700) },
      {
        artifact: h.artifact,
        thinkResult: {
          schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
          status: ThinkResultStatusVo.Success,
          qualityGates: [],
          acceptanceCriteria: [],
        },
        resultJson: new TextVo("{}"),
      },
    );
    assert.equal(res.success, false);
    assert.equal(h.log.git.includes("applyVerified"), false);
    assert.equal(
      h.log.git.some((g) => g.startsWith("push:")),
      false,
    );
    assert.deepEqual(h.log.prGateLabels, [false]);
    assert.equal(h.log.prComments.length, 1);
    assert.match(h.log.prComments[0] ?? "", /Protected path modified/);
    assert.ok(h.log.githubWrites.includes("kanban:wait"));
  });

  it("互換パス handle() は prepare -> think -> apply を順次実行して個別実行と同一結果を返す", async () => {
    const hSeq = buildHarness();
    const seqCtx = hSeq.makeCtx();
    const prep = await hSeq.handler.prepare(seqCtx);
    assert.ok(prep.success && prep.data);
    const thought = await hSeq.handler.think(seqCtx, prep.data);
    assert.ok(thought.success && thought.data);
    const manualRes = await hSeq.handler.apply(seqCtx, prep.data, thought.data);

    const hCompat = buildHarness();
    const compatRes = await hCompat.handler.handle(hCompat.makeCtx());
    assert.deepEqual(compatRes, manualRes);
    assert.ok(hCompat.log.git.includes("exportPatch"));
    assert.ok(hCompat.log.git.includes("applyVerified"));

    // buildThinkContainer 単体でも ImplementThinkHandler が解決でき IGitPublisher は未バインド
    const thinkContainer = buildThinkContainer({});
    assert.ok(thinkContainer.get(DI_TYPES.ImplementThinkHandler));
    assert.equal(thinkContainer.isBound(DI_TYPES.GitPublisher), false);
  });
});
