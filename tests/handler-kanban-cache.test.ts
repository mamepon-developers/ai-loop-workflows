import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import {
  BranchName,
  IssueNumber,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { ReconcileKanbanHandler } from "../src/handler/implement/ReconcileKanbanHandler.ts";
import { ResolveCacheHandler } from "../src/handler/implement/ResolveCacheHandler.ts";
import { SyncKanbanHandler } from "../src/handler/implement/SyncKanbanHandler.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IReconcileKanbanHandler } from "../src/handler/interfaces/IReconcileKanbanHandler.ts";
import type { IResolveCacheHandler } from "../src/handler/interfaces/IResolveCacheHandler.ts";
import type { ISyncKanbanHandler } from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { CacheLogic } from "../src/logic/implement/CacheLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ProjectLogic } from "../src/logic/implement/ProjectLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IActionOutputPresenter } from "../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type {
  IKanbanPresenter,
  KanbanSyncRequestDto,
} from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";

describe("Handler layer Part 1 (AdvanceParentProject / SyncKanban / ReconcileKanban / ResolveCache)", () => {
  it("keeps src/handler/ completely free of concrete implement/* imports from other layers", () => {
    const handlerRoot = join(import.meta.dirname, "..", "src", "handler");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(handlerRoot, sub))) {
        const src = readFileSync(join(handlerRoot, sub, f), "utf8");
        assert.doesNotMatch(src, /from\s+["'][^"']*\/implement\//, f);
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(stages|policies|types)\//,
          f,
        );
      }
  });

  it("opens a configured Project integration PR when all sub-issues reach Release via SyncKanbanHandler", async () => {
    const syncCalls: KanbanSyncRequestDto[] = [],
      createdPrs: Array<{ head: string; base: string; title: string }> = [];
    const requestedReviewers: string[][] = [],
      updatedBodies: string[] = [],
      comments: string[] = [];
    const writtenOutputs: Array<Readonly<Record<string, string>>> = [],
      appliedStatuses: string[] = [];

    const mockKanbanPres = {
      async ensureLabel() {},
      async applyExclusiveStatusLabel(
        _r: RepositorySlug,
        _n: IssueNumber,
        _c: readonly (LabelName | string)[],
        st: KanbanStatus,
      ) {
        appliedStatuses.push(st.getValue());
        return true;
      },
      async syncIssueKanban(req: KanbanSyncRequestDto) {
        syncCalls.push(req);
        return { projectItemId: "PVTI_1" };
      },
    } as unknown as IKanbanPresenter;
    const mockPrPres = {
      renderProjectIntegrationPr: (inp: {
        parentIssueNumber: IssueNumber;
        parentTitle: string;
        headBranch: BranchName;
        baseBranch: BranchName;
      }) => ({
        title: `Integrate #${inp.parentIssueNumber.getValue()} ${inp.headBranch.getValue()}->${inp.baseBranch.getValue()}`,
        body: `Closes #${inp.parentIssueNumber.getValue()}`,
      }),
      createOrUpdatePullRequest: async (
        _r: RepositorySlug,
        inp: { headBranch: BranchName; baseBranch: BranchName; title: string },
      ) => {
        createdPrs.push({
          head: inp.headBranch.getValue(),
          base: inp.baseBranch.getValue(),
          title: inp.title,
        });
        return {
          pullRequestNumber: new PullRequestNumber(199),
          htmlUrl: "https://github.com/o/r/pull/199",
        };
      },
      requestReviewers: async (
        _r: RepositorySlug,
        _p: PullRequestNumber,
        revs: readonly string[],
      ) => {
        requestedReviewers.push([...revs]);
      },
    } as unknown as IPullRequestPresenter;
    const mockIssuePres = {
      upsertProjectIntegrationPrLine: (
        body: string,
        pr?: { number: number; htmlUrl?: string | null } | null,
      ) => `${body}\n統合 PR: #${pr?.number ?? 0}`,
      updateIssueBody: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        body: string,
      ) => {
        updatedBodies.push(body);
      },
      postComment: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        body: string,
      ) => {
        comments.push(body);
      },
    } as unknown as IIssuePresenter;
    const mockOutPres: IActionOutputPresenter = {
      formatOutputs: () => "",
      writeOutputs: (out) => {
        writtenOutputs.push(out);
      },
    };

    const c = new Container();
    for (const [t, impl] of [
      [DI_TYPES.BranchLogic, BranchLogic],
      [DI_TYPES.ConfigLogic, ConfigLogic],
      [DI_TYPES.CacheLogic, CacheLogic],
      [DI_TYPES.KanbanLogic, KanbanLogic],
      [DI_TYPES.RiskLogic, RiskLogic],
      [DI_TYPES.ProjectLogic, ProjectLogic],
      [DI_TYPES.AdvanceParentProjectHandler, AdvanceParentProjectHandler],
      [DI_TYPES.SyncKanbanHandler, SyncKanbanHandler],
      [DI_TYPES.ReconcileKanbanHandler, ReconcileKanbanHandler],
      [DI_TYPES.ResolveCacheHandler, ResolveCacheHandler],
    ] as const)
      c.bind(t)
        .to(impl as never)
        .inSingletonScope();
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      mockKanbanPres,
    );
    c.bind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(mockPrPres);
    c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
      mockIssuePres,
    );
    c.bind<IActionOutputPresenter>(
      DI_TYPES.ActionOutputPresenter,
    ).toConstantValue(mockOutPres);

    const repo = new RepositorySlug("mamepon-developers/ai-loop-workflows");
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        issue: "feature/issue-{{ISSUE_NUMBER}}",
      },
      reviewers: ["alice"],
    });
    const parent: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(152),
      state: "open",
      title: "DIP Project",
      body: "Overview",
      labels: [new LabelName("status:project")],
      status: KanbanStatus.Project,
      impact: RiskImpact.Medium,
      severity: RiskSeverity.Medium,
    };
    const child: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(161),
      state: "closed",
      title: "Handler Part 1",
      body: "",
      labels: [new LabelName("AI"), new LabelName("status:release")],
      status: KanbanStatus.Release,
      impact: RiskImpact.Medium,
      severity: RiskSeverity.Low,
    };

    const syncRes = await c
      .get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler)
      .handle({
        issue: child,
        config,
        eventAction: "closed",
        hasParent: true,
        parentAdvanceContext: {
          repository: repo,
          config,
          defaultBranch: new BranchName("develop"),
          hierarchy: {
            parent,
            subIssues: [child],
            integrationBranch: new BranchName("feature/base-issue-152"),
          },
        },
      });
    assert.equal(
      syncRes.success && syncRes.data?.synced && syncRes.data.advancedParent,
      true,
    );
    assert.equal(syncCalls.length, 1);
    assert.deepEqual(createdPrs, [
      {
        head: "feature/base-issue-152",
        base: "develop",
        title: "Integrate #152 feature/base-issue-152->develop",
      },
    ]);
    assert.deepEqual(requestedReviewers, [["alice"]]);
    assert.equal(
      updatedBodies.length === 1 && /統合 PR/.test(comments[0]),
      true,
    );

    const reconcile = c.get<IReconcileKanbanHandler>(
      DI_TYPES.ReconcileKanbanHandler,
    );
    const graceRes = await reconcile.handle({
      repository: repo,
      config,
      nowMs: Date.parse("2026-12-07T12:00:20Z"),
      candidates: [
        {
          issueNumber: new IssueNumber(161),
          boardStatus: KanbanStatus.Backlog,
          labelStatus: KanbanStatus.Ready,
          labels: [new LabelName("status:ready")],
          state: "open",
          boardStatusOptionName: "Backlog",
          issueEvents: [
            {
              id: 1,
              event: "labeled",
              label: { name: "status:ready" },
              created_at: "2026-12-07T12:00:00Z",
            },
          ],
        },
      ],
    });
    assert.deepEqual(graceRes.success ? graceRes.data : null, {
      updatedBoardToLabel: 0,
      updatedLabelToBoard: 0,
      dryRun: false,
    });

    const driftRes = await reconcile.handle({
      repository: repo,
      config,
      nowMs: Date.parse("2026-12-07T12:05:00Z"),
      candidates: [
        {
          issueNumber: new IssueNumber(161),
          boardStatus: KanbanStatus.InProgress,
          labelStatus: KanbanStatus.Ready,
          labels: [new LabelName("status:ready")],
          state: "open",
          boardStatusOptionName: "InProgress",
        },
        {
          issueNumber: new IssueNumber(162),
          boardStatus: null,
          labelStatus: KanbanStatus.Backlog,
          labels: [new LabelName("status:backlog")],
          state: "open",
          boardStatusOptionName: "",
        },
      ],
    });
    assert.deepEqual(driftRes.success ? driftRes.data : null, {
      updatedBoardToLabel: 0,
      updatedLabelToBoard: 2,
      dryRun: false,
    });
    assert.deepEqual(appliedStatuses, []);

    const cacheRes = await c
      .get<IResolveCacheHandler>(DI_TYPES.ResolveCacheHandler)
      .handle({
        existingLockfiles: ["package-lock.json"],
        packageManager: "npm@10",
        lockfileHash: "deadbeef",
        homeDir: "/home/r",
        platform: "linux",
        arch: "x64",
        nodeMajor: "24",
        date: new Date("2026-12-07T00:00:00Z"),
      });
    assert.equal(
      cacheRes.success && cacheRes.data?.["pm-key"],
      "ai-loop-pm-linux-npm-deadbeef",
    );
    assert.equal(writtenOutputs.length, 1);
  });

  it("ReconcileKanbanHandler only syncs label -> board and never rewrites labels or advances the parent Project", async () => {
    const syncedStatuses: string[] = [];
    let appliedLabels = 0,
      parentAdvances = 0;
    const mockKanbanPres = {
      async applyExclusiveStatusLabel() {
        appliedLabels += 1;
        return true;
      },
      async syncIssueKanban(req: KanbanSyncRequestDto) {
        syncedStatuses.push(req.status?.getValue() ?? "");
        return { projectItemId: "PVTI_1" };
      },
    } as unknown as IKanbanPresenter;
    const c = new Container();
    for (const [t, impl] of [
      [DI_TYPES.BranchLogic, BranchLogic],
      [DI_TYPES.ConfigLogic, ConfigLogic],
      [DI_TYPES.KanbanLogic, KanbanLogic],
      [DI_TYPES.RiskLogic, RiskLogic],
      [DI_TYPES.ReconcileKanbanHandler, ReconcileKanbanHandler],
    ] as const)
      c.bind(t)
        .to(impl as never)
        .inSingletonScope();
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      mockKanbanPres,
    );
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      board: { reconcileMode: "board-wins" },
    });
    const repo = new RepositorySlug("mamepon-developers/ai-loop-workflows");
    const candidates = [
      {
        issueNumber: new IssueNumber(171),
        boardStatus: KanbanStatus.Release,
        labelStatus: KanbanStatus.InReview,
        labels: [new LabelName("status:inreview")],
        state: "open",
        boardStatusOptionName: "Release",
      },
      {
        issueNumber: new IssueNumber(172),
        boardStatus: KanbanStatus.Release,
        labelStatus: null,
        labels: [new LabelName("AI")],
        state: "open",
        boardStatusOptionName: "Release",
      },
    ] as const;
    const reconcile = c.get<IReconcileKanbanHandler>(
      DI_TYPES.ReconcileKanbanHandler,
    );
    for (const reconcileModeOverride of [
      "board-wins",
      "latest-wins",
      null,
    ] as const) {
      const res = await reconcile.handle({
        repository: repo,
        config,
        reconcileModeOverride,
        nowMs: Date.parse("2026-12-07T12:05:00Z"),
        candidates,
        loadParentAdvanceContext: async () => {
          parentAdvances += 1;
          return null;
        },
      });
      assert.deepEqual(res.success ? res.data : null, {
        updatedBoardToLabel: 0,
        updatedLabelToBoard: 1,
        dryRun: false,
      });
    }
    assert.deepEqual(syncedStatuses, ["inreview", "inreview", "inreview"]);
    assert.equal(appliedLabels, 0);
    assert.equal(parentAdvances, 0);

    const dryRes = await reconcile.handle({
      repository: repo,
      config,
      dryRun: true,
      candidates,
    });
    assert.deepEqual(dryRes.success ? dryRes.data : null, {
      updatedBoardToLabel: 0,
      updatedLabelToBoard: 0,
      dryRun: true,
    });
    assert.equal(syncedStatuses.length, 3);
  });
});
