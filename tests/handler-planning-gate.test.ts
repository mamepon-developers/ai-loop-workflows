import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type {
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import type { IShellExecutor } from "../core/entities/utility/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { DecomposeProjectHandler } from "../src/handler/implement/DecomposeProjectHandler.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import { WriteSpecHandler } from "../src/handler/implement/WriteSpecHandler.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IEvaluateGateHandler } from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ProjectLogic } from "../src/logic/implement/ProjectLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type {
  IKanbanPresenter,
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
} from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";

type HarnessState = {
  nextJson: unknown;
  failQualityGate: boolean;
  failClaude: boolean;
};

const createHarness = (startIssueNum: number) => {
  const state: HarnessState = {
    nextJson: {},
    failQualityGate: false,
    failClaude: false,
  };
  let nextIssueNum = startIssueNum;
  const synced: KanbanLabelSyncRequestDto[] = [],
    kanbanSynced: KanbanSyncRequestDto[] = [],
    waitComments: string[] = [],
    gateLabels: boolean[] = [],
    createdBranches: string[] = [],
    claudeRequests: Array<Parameters<IClaudeRepository["runJson"]>[0]> = [];

  const mockClaude: IClaudeRepository = {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
      claudeRequests.push(req);
      if (state.failClaude) throw new Error("claude failed");
      return state.nextJson as T;
    },
    runAgent: async () => {},
  };
  const mockKanban = {
    async ensureLabel() {},
    async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
      synced.push(req);
    },
    async syncIssueKanban(req: KanbanSyncRequestDto) {
      kanbanSynced.push(req);
      return { projectItemId: "PVTI_1" };
    },
  } as unknown as IKanbanPresenter;
  const mockIssue = {
    renderSpecBody: (v: Record<string, unknown>) =>
      `<!-- ai-spec-generated -->\n${String(v.OVERVIEW_SECTION ?? "")}`,
    renderReviewGateComment: ({
      verdict,
    }: {
      verdict: { verdictHeader: string };
    }) => verdict.verdictHeader,
    formatProjectIntegrationPrLine: () => "統合 PR: 未作成",
    postComment: async () => {},
    postWaitComment: async (
      _r: RepositorySlug,
      _n: IssueNumber,
      reason: string,
    ) => {
      waitComments.push(reason);
    },
    createIssue: async (_r: RepositorySlug, inp: { title: string }) => {
      const n = ++nextIssueNum;
      return {
        id: n,
        nodeId: `N_${n}`,
        issueNumber: new IssueNumber(n),
        htmlUrl: `https://github.com/o/r/issues/${n}`,
        title: inp.title,
      };
    },
    updateIssueBody: async () => {},
    addLabels: async () => {},
    linkSubIssue: async () => {},
  } as unknown as IIssuePresenter;
  const mockPr = {
    createRemoteBranchFromBase: async (_r: RepositorySlug, b: BranchName) => {
      createdBranches.push(b.getValue());
      return { created: true };
    },
    setAutoReleaseGateLabel: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      eligible: boolean,
    ) => {
      gateLabels.push(eligible);
    },
  } as unknown as IPullRequestPresenter;
  const mockShell = new ShellExecutor({
    runFn: (cmd) => {
      if (state.failQualityGate && cmd.includes("test"))
        throw new Error("test failed");
    },
    captureFn: () => "",
  });

  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.ProjectLogic, ProjectLogic],
    [DI_TYPES.DecomposeProjectHandler, DecomposeProjectHandler],
    [DI_TYPES.WriteSpecHandler, WriteSpecHandler],
    [DI_TYPES.EvaluateGateHandler, EvaluateGateHandler],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue(
    mockClaude,
  );
  c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
    mockKanban,
  );
  c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(mockIssue);
  c.bind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter).toConstantValue(
    mockPr,
  );
  c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(mockShell);
  c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).to(GitWorkspace);

  const repo = new RepositorySlug("mamepon-developers/toheros");
  const projIssue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(152),
    state: ItemStateVo.Open,
    title: new TextVo("Project"),
    body: new BodyVo("Spec"),
    labels: [new LabelName("AI"), new LabelName("status:project")],
    status: KanbanStatus.Project,
    impact: null,
    severity: null,
  };
  return {
    repo,
    projIssue,
    state,
    synced,
    kanbanSynced,
    waitComments,
    gateLabels,
    createdBranches,
    claudeRequests,
    configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    decomposer: c.get<IDecomposeProjectHandler>(
      DI_TYPES.DecomposeProjectHandler,
    ),
    writer: c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler),
    gate: c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
  };
};

describe("Handler layer Part 2 (DecomposeProject / WriteSpec / EvaluateGate)", () => {
  it("keeps src/handler/ free of concrete implement/* imports across layers", () => {
    const root = join(import.meta.dirname, "..", "src", "handler");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(root, sub))) {
        const src = readFileSync(join(root, sub, f), "utf8");
        assert.doesNotMatch(src, /from\s+["'][^"']*\/implement\//, f);
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(stages|policies|types)\//,
          f,
        );
      }
  });

  it("handles normal flows and Wait/Backlog escalations across DecomposeProject, WriteSpec, and EvaluateGate via DI", async () => {
    let nextJson: unknown = {},
      failQualityGate = false,
      nextIssueNum = 200;
    const synced: KanbanLabelSyncRequestDto[] = [],
      waitComments: string[] = [],
      gateLabels: boolean[] = [],
      createdBranches: string[] = [];

    const mockClaude: IClaudeRepository = {
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>() => nextJson as T,
      runAgent: async () => {},
    };
    const mockKanban = {
      async ensureLabel() {},
      async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
        synced.push(req);
      },
      async syncIssueKanban(req: KanbanSyncRequestDto) {
        synced.push(req);
        return { projectItemId: "PVTI_1" };
      },
    } as unknown as IKanbanPresenter;
    const mockIssue = {
      renderSpecBody: (v: Record<string, unknown>) =>
        `<!-- ai-spec-generated -->\n${String(v.OVERVIEW_SECTION ?? "")}`,
      renderReviewGateComment: ({
        verdict,
      }: {
        verdict: { verdictHeader: string };
      }) => verdict.verdictHeader,
      formatProjectIntegrationPrLine: () => "統合 PR: 未作成",
      postComment: async () => {},
      postWaitComment: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        reason: string,
      ) => {
        waitComments.push(reason);
      },
      createIssue: async (_r: RepositorySlug, inp: { title: string }) => {
        const n = ++nextIssueNum;
        return {
          id: n,
          nodeId: `N_${n}`,
          issueNumber: new IssueNumber(n),
          htmlUrl: `https://github.com/o/r/issues/${n}`,
          title: inp.title,
        };
      },
      updateIssueBody: async () => {},
      addLabels: async () => {},
      linkSubIssue: async () => {},
    } as unknown as IIssuePresenter;
    const mockPr = {
      createRemoteBranchFromBase: async (_r: RepositorySlug, b: BranchName) => {
        createdBranches.push(b.getValue());
        return { created: true };
      },
      setAutoReleaseGateLabel: async (
        _r: RepositorySlug,
        _p: PullRequestNumber,
        eligible: boolean,
      ) => {
        gateLabels.push(eligible);
      },
    } as unknown as IPullRequestPresenter;
    const mockShell = new ShellExecutor({
      runFn: (cmd) => {
        if (failQualityGate && cmd.includes("test"))
          throw new Error("test failed");
      },
      captureFn: () => "",
    });

    const c = new Container();
    for (const [t, impl] of [
      [DI_TYPES.BranchLogic, BranchLogic],
      [DI_TYPES.ConfigLogic, ConfigLogic],
      [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
      [DI_TYPES.KanbanLogic, KanbanLogic],
      [DI_TYPES.RiskLogic, RiskLogic],
      [DI_TYPES.ProjectLogic, ProjectLogic],
      [DI_TYPES.DecomposeProjectHandler, DecomposeProjectHandler],
      [DI_TYPES.WriteSpecHandler, WriteSpecHandler],
      [DI_TYPES.EvaluateGateHandler, EvaluateGateHandler],
    ] as const)
      c.bind(t)
        .to(impl as never)
        .inSingletonScope();
    c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue(
      mockClaude,
    );
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      mockKanban,
    );
    c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(mockIssue);
    c.bind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(mockPr);
    c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(mockShell);
    c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).to(GitWorkspace);

    const repo = new RepositorySlug("mamepon-developers/toheros"),
      config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
        branches: { projectBase: "feature/base-issue-{{ISSUE_NUMBER}}" },
      });
    const projIssue: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(152),
      state: ItemStateVo.Open,
      title: new TextVo("Project"),
      body: new BodyVo("Spec"),
      labels: [new LabelName("AI"), new LabelName("status:project")],
      status: KanbanStatus.Project,
      impact: null,
      severity: null,
    };

    const decomposer = c.get<IDecomposeProjectHandler>(
      DI_TYPES.DecomposeProjectHandler,
    );
    nextJson = {
      needs_human_decision: true,
      decision_reason: "Ambiguous scope",
    };
    const decWait = await decomposer.handle({
      issue: projIssue,
      config,
      defaultBranch: new BranchName("develop"),
    });
    assert.equal(
      decWait.success &&
        decWait.data?.outcome === "escalated_wait" &&
        synced.at(-1)?.status?.equals(KanbanStatus.Wait) &&
        /Ambiguous scope/.test(waitComments[0]),
      true,
    );

    nextJson = {
      needs_human_decision: false,
      decomposition_summary: "2 steps",
      tasks: [
        { title: "Step 1", impact: "Low", severity: "Low", ai_eligible: true },
        {
          title: "Step 2",
          impact: "High",
          severity: "High",
          ai_eligible: true,
        },
      ],
    };
    const decOk = await decomposer.handle({
      issue: projIssue,
      config,
      defaultBranch: new BranchName("develop"),
    });
    assert.equal(
      decOk.success &&
        decOk.data?.outcome === "decomposed" &&
        decOk.data.createdChildNumbers.length === 2,
      true,
    );
    assert.deepEqual(createdBranches, ["feature/base-issue-152"]);

    const writer = c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler);
    const blankIssue: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(162),
      state: ItemStateVo.Open,
      title: new TextVo("Blank task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI"), new LabelName("status:backlog")],
      status: KanbanStatus.Backlog,
      impact: null,
      severity: null,
    };
    const syncedBeforeSpec = synced.length;
    const openedSkipped = await writer.handle({
      issue: { ...blankIssue, labels: [] },
      config,
      eventAction: "opened",
    });
    assert.equal(
      openedSkipped.success &&
        openedSkipped.data?.outcome === "skipped" &&
        synced.length === syncedBeforeSpec,
      true,
    );
    const projectOpenedSkipped = await writer.handle({
      issue: projIssue,
      config,
      eventAction: "opened",
    });
    assert.equal(
      projectOpenedSkipped.success &&
        projectOpenedSkipped.data?.outcome === "skipped" &&
        synced.length === syncedBeforeSpec,
      true,
    );
    nextJson = {
      impact: "Low",
      severity: "Medium",
      needs_human_decision: true,
      decision_reason: "Need details",
    };
    const specDeferred = await writer.handle({
      issue: { ...blankIssue, labels: [new LabelName("AI")], status: null },
      config,
      eventAction: "labeled",
    });
    assert.equal(
      specDeferred.success &&
        specDeferred.data?.outcome === "deferred_blank_human_decision" &&
        specDeferred.data.status?.equals(KanbanStatus.Backlog),
      true,
    );
    nextJson = {
      impact: "Low",
      severity: "Low",
      needs_human_decision: false,
      overview: "Clean spec",
    };
    const specWritten = await writer.handle({
      issue: { ...blankIssue, body: new BodyVo("") },
      config,
      eventAction: "labeled",
      issueComments: [
        {
          body: "Initial memo via comment",
          user: { login: "alice", type: "User" },
        },
      ],
    });
    assert.equal(specWritten.success && specWritten.data?.outcome, "written");

    const gate = c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler);
    const prCtx: PullRequestContextDto = {
      repository: repo,
      pullRequestNumber: new PullRequestNumber(182),
      linkedIssueNumber: new IssueNumber(162),
      headBranch: new BranchName("feature/issue-162"),
      baseBranch: new BranchName("feature/base-issue-152"),
      title: new TextVo("feat"),
      body: new BodyVo("Closes #162"),
      labels: [new LabelName("AI")],
    };
    const linked: IssueContextDto = {
      ...blankIssue,
      status: KanbanStatus.InReview,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    };
    failQualityGate = true;
    assert.equal(
      !(
        await gate.handle({
          pullRequest: prCtx,
          linkedIssue: linked,
          config,
          numstatOutput: "5\t1\tsrc/a.ts",
          rawDiffOutput: "",
        })
      ).success &&
        gateLabels.at(-1) === false &&
        synced.at(-1)?.status?.equals(KanbanStatus.Wait),
      true,
    );
    failQualityGate = false;
    nextJson = {
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "LGTM",
    };
    const gatePass = await gate.handle({
      pullRequest: prCtx,
      linkedIssue: linked,
      config,
      numstatOutput: "5\t1\tsrc/a.ts",
      rawDiffOutput: "",
    });
    assert.equal(
      gatePass.success &&
        gatePass.data?.verdict?.eligible.getValue() === true &&
        gateLabels.at(-1) === true &&
        synced.at(-1)?.status?.equals(KanbanStatus.InReview),
      true,
    );
    nextJson = {
      impact: "High",
      severity: "High",
      spec_aligned: false,
      reason: "Risky",
    };
    const gateBlock = await gate.handle({
      pullRequest: prCtx,
      linkedIssue: linked,
      config,
      numstatOutput: "5\t1\tsrc/a.ts",
      rawDiffOutput: "",
    });
    assert.equal(
      gateBlock.success &&
        gateBlock.data?.verdict?.eligible.getValue() === false &&
        gateLabels.at(-1) === false &&
        synced.at(-1)?.status?.equals(KanbanStatus.Wait),
      true,
    );
  });

  it("updates kanban via syncIssueLabels only and never calls syncIssueKanban (Projects v2 is left to kanban-sync)", async () => {
    const h = createHarness(300);
    const { state, synced: labelSyncs, kanbanSynced, repo, projIssue } = h;
    const config = h.configLogic.normalizeConfig({});
    const decomposer = h.decomposer;
    state.nextJson = { needs_human_decision: true, decision_reason: "?" };
    await decomposer.handle({
      issue: projIssue,
      config,
      defaultBranch: new BranchName("develop"),
    });
    assert.equal(labelSyncs[0]?.status?.equals(KanbanStatus.Project), true);
    assert.equal(labelSyncs.at(-1)?.status?.equals(KanbanStatus.Wait), true);
    state.nextJson = {
      needs_human_decision: false,
      tasks: [
        { title: "Step 1", impact: "Low", severity: "Low", ai_eligible: true },
      ],
    };
    await decomposer.handle({
      issue: projIssue,
      config,
      defaultBranch: new BranchName("develop"),
    });
    const child = labelSyncs.at(-1);
    assert.equal(child?.issueNumber.getValue(), 301);
    assert.equal(child?.impact?.equals(RiskImpact.Low), true);
    assert.equal(child?.severity?.equals(RiskSeverity.Low), true);

    const writer = h.writer;
    const issue: IssueContextDto = {
      ...projIssue,
      issueNumber: new IssueNumber(162),
      title: new TextVo("Task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };
    state.nextJson = {
      impact: "Low",
      severity: "Medium",
      needs_human_decision: false,
      overview: "Spec",
    };
    const syncsBeforeSpec = labelSyncs.length;
    const written = await writer.handle({
      issue,
      config,
      eventAction: "labeled",
    });
    assert.equal(written.success && written.data?.outcome, "written");
    // status ラベルは Claude 完了後の 1 回のみ付与される（事前の Backlog 付与なし）
    assert.equal(labelSyncs.length, syncsBeforeSpec + 1);
    const specSync = labelSyncs.at(-1);
    assert.equal(specSync?.status?.equals(KanbanStatus.Backlog), true);
    assert.equal(specSync?.impact?.equals(RiskImpact.Low), true);
    assert.equal(specSync?.severity?.equals(RiskSeverity.Medium), true);

    const gate = h.gate;
    const gateCtx = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(182),
        linkedIssueNumber: new IssueNumber(162),
        headBranch: new BranchName("feature/issue-162"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("feat"),
        body: new BodyVo("Closes #162"),
        labels: [new LabelName("AI")],
      },
      linkedIssue: {
        ...issue,
        status: KanbanStatus.InReview,
        impact: RiskImpact.Low,
        severity: RiskSeverity.Low,
      },
      config,
      numstatOutput: "5\t1\tsrc/a.ts",
      rawDiffOutput: "",
    };
    state.failQualityGate = true;
    await gate.handle(gateCtx);
    assert.equal(labelSyncs.at(-1)?.status?.equals(KanbanStatus.Wait), true);
    state.failQualityGate = false;
    state.nextJson = {
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "LGTM",
    };
    await gate.handle(gateCtx);
    const verdictSync = labelSyncs.at(-1);
    assert.equal(verdictSync?.status?.equals(KanbanStatus.InReview), true);
    assert.equal(verdictSync?.impact?.equals(RiskImpact.Low), true);
    assert.equal(verdictSync?.severity?.equals(RiskSeverity.Low), true);

    assert.equal(kanbanSynced.length, 0);
    assert.ok(labelSyncs.length >= 7);
    for (const req of labelSyncs) assert.equal("board" in req, false);
  });

  it("never calls syncIssueKanban on gate2-disabled and WriteSpec / DecomposeProject error (catch) branches", async () => {
    const h = createHarness(400);
    const {
      state,
      synced,
      kanbanSynced,
      waitComments,
      gateLabels,
      repo,
      projIssue,
    } = h;
    const config = h.configLogic.normalizeConfig({});

    // DecomposeProject: catch 分岐で Wait へ退避
    state.failClaude = true;
    const decErr = await h.decomposer.handle({
      issue: projIssue,
      config,
      defaultBranch: new BranchName("develop"),
    });
    assert.equal(decErr.success, false);
    assert.equal(synced.at(-1)?.status?.equals(KanbanStatus.Wait), true);
    assert.equal(synced.at(-1)?.issueNumber.getValue(), 152);
    assert.match(waitComments.at(-1) ?? "", /エラーが発生しました/);

    // WriteSpec: catch 分岐で Backlog のまま（ラベル同期は 1 回のみ）
    const issue: IssueContextDto = {
      ...projIssue,
      issueNumber: new IssueNumber(162),
      title: new TextVo("Task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };
    const beforeSpec = synced.length;
    const specErr = await h.writer.handle({
      issue,
      config,
      eventAction: "labeled",
    });
    assert.equal(specErr.success, false);
    assert.equal(synced.length, beforeSpec + 1);
    assert.equal(synced.at(-1)?.status?.equals(KanbanStatus.Backlog), true);
    state.failClaude = false;

    // EvaluateGate: gate2.enabled === false で InReview
    const gate2Off = h.configLogic.normalizeConfig({
      guardrails: { gate2: { enabled: false } },
    });
    const res = await h.gate.handle({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(182),
        linkedIssueNumber: new IssueNumber(162),
        headBranch: new BranchName("feature/issue-162"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("feat"),
        body: new BodyVo("Closes #162"),
        labels: [new LabelName("AI")],
      },
      linkedIssue: { ...issue, status: KanbanStatus.InReview },
      config: gate2Off,
      numstatOutput: "5\t1\tsrc/a.ts",
      rawDiffOutput: "",
    });
    assert.equal(
      res.success && res.data?.outcome === "gate2_disabled_eligible",
      true,
    );
    assert.equal(gateLabels.at(-1), true);
    assert.equal(synced.at(-1)?.status?.equals(KanbanStatus.InReview), true);

    assert.equal(kanbanSynced.length, 0);
    for (const req of synced) assert.equal("board" in req, false);
  });

  it("passes role-specific model/effort and slim REPO_CONFIG_JSON across WriteSpec, DecomposeProject, and EvaluateGate (#376)", async () => {
    const h = createHarness(500);
    const defaultConfig = h.configLogic.normalizeConfig({
      board: { owner: "org", projectNumber: 9 },
    });
    const blankIssue: IssueContextDto = {
      ...h.projIssue,
      issueNumber: new IssueNumber(501),
      title: new TextVo("Spec task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };

    h.state.nextJson = {
      impact: "Low",
      severity: "Low",
      needs_human_decision: false,
      overview: "Spec",
    };
    await h.writer.handle({
      issue: blankIssue,
      config: defaultConfig,
      eventAction: "labeled",
    });

    h.state.nextJson = {
      needs_human_decision: false,
      tasks: [
        { title: "Step 1", impact: "Low", severity: "Low", ai_eligible: true },
      ],
    };
    await h.decomposer.handle({
      issue: h.projIssue,
      config: defaultConfig,
      defaultBranch: new BranchName("develop"),
    });

    h.state.nextJson = {
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "OK",
    };
    await h.gate.handle({
      pullRequest: {
        repository: h.repo,
        pullRequestNumber: new PullRequestNumber(550),
        linkedIssueNumber: new IssueNumber(501),
        headBranch: new BranchName("feature/issue-501"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("feat"),
        body: new BodyVo("Closes #501"),
        labels: [new LabelName("AI")],
      },
      linkedIssue: { ...blankIssue, status: KanbanStatus.InReview },
      config: defaultConfig,
      numstatOutput: "2\t1\tsrc/a.ts",
      rawDiffOutput: "",
    });

    assert.equal(h.claudeRequests.length, 3);
    assert.equal(h.claudeRequests[0]?.promptFileName, "spec-writer.md");
    assert.equal(h.claudeRequests[0]?.model, "sonnet");
    assert.equal(h.claudeRequests[0]?.effort, "");

    assert.equal(h.claudeRequests[1]?.promptFileName, "project-decomposer.md");
    assert.equal(h.claudeRequests[1]?.model, "sonnet");
    assert.equal(h.claudeRequests[1]?.effort, "");

    assert.equal(h.claudeRequests[2]?.promptFileName, "review-judge.md");
    assert.equal(h.claudeRequests[2]?.model, "sonnet");
    assert.equal(h.claudeRequests[2]?.effort, "");

    const expectedRepoConfigJson =
      h.configLogic.buildPromptRepoConfigJson(defaultConfig);
    for (const req of [h.claudeRequests[0], h.claudeRequests[1]]) {
      const repoConfigJson = String(req?.variables?.REPO_CONFIG_JSON ?? "");
      assert.equal(repoConfigJson, expectedRepoConfigJson);
      const parsed = JSON.parse(repoConfigJson) as Record<string, unknown>;
      for (const excluded of [
        "board",
        "anthropic",
        "branches",
        "pullRequest",
      ]) {
        assert.equal(excluded in parsed, false);
      }
    }

    const customConfig = h.configLogic.normalizeConfig({
      anthropic: {
        models: {
          specWriter: "opus",
          projectDecomposer: "opus",
          reviewJudge: "haiku",
        },
        efforts: {
          specWriter: "high",
          reviewJudge: "low",
        },
      },
    });
    await h.writer.handle({
      issue: blankIssue,
      config: customConfig,
      eventAction: "labeled",
    });
    assert.equal(h.claudeRequests[3]?.model, "opus");
    assert.equal(h.claudeRequests[3]?.effort, "high");
  });
});
