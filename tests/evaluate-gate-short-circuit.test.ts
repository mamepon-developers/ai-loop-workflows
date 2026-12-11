import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import type { IShellExecutor } from "../core/entities/utility/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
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
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import type { IEvaluateGateHandler } from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type {
  IKanbanPresenter,
  KanbanLabelSyncRequestDto,
} from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";

type ReviewGateCommentInput = Parameters<
  IIssuePresenter["renderReviewGateComment"]
>[0];

const createHarness = (judge: unknown) => {
  const runJsonCalls: string[] = [],
    synced: KanbanLabelSyncRequestDto[] = [],
    gateLabels: boolean[] = [],
    rendered: ReviewGateCommentInput[] = [],
    comments: string[] = [];

  const mockClaude: IClaudeRepository = {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(opts: { promptFileName: string }) => {
      runJsonCalls.push(opts.promptFileName);
      return judge as T;
    },
    runAgent: async () => {},
  } as unknown as IClaudeRepository;
  const mockKanban = {
    async ensureLabel() {},
    async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
      synced.push(req);
    },
    async syncIssueKanban() {
      throw new Error("syncIssueKanban must not be called");
    },
  } as unknown as IKanbanPresenter;
  const mockIssue = {
    renderReviewGateComment: (input: ReviewGateCommentInput) => {
      rendered.push(input);
      return `${input.verdict.verdictHeader}\n${input.guardrail.violations.join("\n")}\n${input.aiReason}`;
    },
    postComment: async (_r: RepositorySlug, _n: IssueNumber, body: string) => {
      comments.push(body);
    },
  } as unknown as IIssuePresenter;
  const mockPr = {
    setAutoReleaseGateLabel: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      eligible: boolean,
    ) => {
      gateLabels.push(eligible);
    },
  } as unknown as IPullRequestPresenter;
  const mockShell = new ShellExecutor({
    runFn: () => {},
    captureFn: () => "",
  });

  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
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
  const linkedIssue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(162),
    state: "open",
    title: "Task",
    body: "Spec",
    labels: [new LabelName("AI")],
    status: KanbanStatus.InReview,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
  const pullRequest = {
    repository: repo,
    pullRequestNumber: new PullRequestNumber(182),
    linkedIssueNumber: new IssueNumber(162),
    headBranch: new BranchName("feature/issue-162"),
    baseBranch: new BranchName("develop"),
    title: "feat",
    body: "Closes #162",
    labels: [new LabelName("AI")],
  };
  return {
    runJsonCalls,
    synced,
    gateLabels,
    rendered,
    comments,
    pullRequest,
    linkedIssue,
    configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    gate: c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
  };
};

const LGTM = {
  impact: "Low",
  severity: "Low",
  spec_aligned: true,
  reason: "LGTM",
};

describe("EvaluateGateHandler short-circuits review-judge when the verdict is deterministic", () => {
  it("skips Claude and escalates to Wait (Medium / Medium) on hard guardrail violations", async () => {
    const h = createHarness(LGTM);
    const config = h.configLogic.normalizeConfig({});
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config,
      numstatOutput: "1\t1\tpackage.json\n5\t1\tsrc/a.ts",
      rawDiffOutput: "",
    });
    assert.equal(res.success, true);
    assert.equal(res.data?.outcome, "evaluated");
    assert.equal(h.runJsonCalls.length, 0);
    assert.deepEqual(h.gateLabels, [false]);
    assert.equal(res.data?.verdict?.eligible, false);
    assert.equal(res.data?.verdict?.hardPassed, false);
    const sync = h.synced.at(-1);
    assert.equal(sync?.status?.equals(KanbanStatus.Wait), true);
    assert.equal(sync?.impact?.equals(RiskImpact.Medium), true);
    assert.equal(sync?.severity?.equals(RiskSeverity.Medium), true);
    assert.match(
      h.comments.at(-1) ?? "",
      /Protected path modified: `package\.json`/,
    );
    assert.match(
      h.rendered.at(-1)?.aiReason ?? "",
      /決定論的判定のため AI 判定を省略/,
    );
  });

  it("skips Claude and passes to InReview when checkRiskMatrix and checkSpecAlignment are both disabled", async () => {
    const h = createHarness(LGTM);
    const config = h.configLogic.normalizeConfig({
      guardrails: {
        gate2: { checkRiskMatrix: false, checkSpecAlignment: false },
      },
    });
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config,
      numstatOutput: "5\t1\tsrc/a.ts",
      rawDiffOutput: "",
    });
    assert.equal(res.success, true);
    assert.equal(h.runJsonCalls.length, 0);
    assert.equal(res.data?.verdict?.eligible, true);
    assert.deepEqual(h.gateLabels, [true]);
    const sync = h.synced.at(-1);
    assert.equal(sync?.status?.equals(KanbanStatus.InReview), true);
    // フォールバック値（Medium / Medium）で既存の impact / severity ラベルを上書きしない
    assert.equal(sync?.impact ?? null, null);
    assert.equal(sync?.severity ?? null, null);
    assert.match(
      h.rendered.at(-1)?.aiReason ?? "",
      /決定論的判定のため AI 判定を省略/,
    );
  });

  it("calls review-judge exactly once and reflects its verdict in the normal case", async () => {
    const h = createHarness(LGTM);
    const config = h.configLogic.normalizeConfig({});
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config,
      numstatOutput: "5\t1\tsrc/a.ts",
      rawDiffOutput: "",
    });
    assert.equal(res.success, true);
    assert.deepEqual(h.runJsonCalls, ["review-judge.md"]);
    assert.equal(res.data?.verdict?.eligible, true);
    assert.deepEqual(h.gateLabels, [true]);
    const sync = h.synced.at(-1);
    assert.equal(sync?.status?.equals(KanbanStatus.InReview), true);
    assert.equal(sync?.impact?.equals(RiskImpact.Low), true);
    assert.equal(sync?.severity?.equals(RiskSeverity.Low), true);
    assert.equal(h.rendered.at(-1)?.aiReason, "LGTM");
  });
});
