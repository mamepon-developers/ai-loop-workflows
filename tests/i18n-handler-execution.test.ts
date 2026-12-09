import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/ai-loop-workflows"),
  noop = async () => {};
type AnyH = { handle(x: unknown): Promise<{ success: boolean }> };

function buildHarness(failGate = false) {
  const c = createContainer({}),
    comments: string[] = [],
    prBodies: string[] = [],
    gateLabels: boolean[] = [],
    bind = (t: symbol, v: unknown) => c.rebind(t).toConstantValue(v);
  bind(DI_TYPES.KanbanPresenter, {
    ensureLabel: noop,
    syncIssueLabels: noop,
    syncIssueKanban: noop,
  });
  bind(DI_TYPES.ClientLabelApi, {
    addLabels: noop,
    listLabels: async () => [],
    removeLabel: noop,
    setLabels: async (_r: unknown, _n: unknown, l: string[]) =>
      void gateLabels.push(l.includes("auto-release:eligible")),
  });
  bind(DI_TYPES.ClientIssueApi, {
    updateBody: noop,
    close: noop,
    createComment: async (_r: unknown, _n: unknown, b: string) =>
      void comments.push(b),
  });
  bind(DI_TYPES.ClientPullRequestApi, {
    findOpenByHead: async () => null,
    requestReviewers: noop,
    replyToReviewComment: noop,
    squashMerge: noop,
    create: async (_r: unknown, inp: { body: string }) => {
      prBodies.push(inp.body);
      return {
        kind: "created",
        pullRequest: {
          pullRequestNumber: new vo.PullRequestNumber(500),
          htmlUrl: "https://e/500",
        },
      };
    },
  });
  bind(DI_TYPES.ClaudeRepository, {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async () => ({
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "OK",
    }),
    runAgent: noop,
  });
  bind(
    DI_TYPES.ShellExecutor,
    new ShellExecutor({
      runFn: (cmd) => {
        if (failGate && cmd.includes("test")) throw new Error("ci fail");
      },
      captureFn: (cmd) => (cmd.includes("status") ? "M src/a.ts" : ""),
    }),
  );
  const run = (t: symbol, ctx: unknown) => c.get<AnyH>(t).handle(ctx);
  return {
    comments,
    prBodies,
    gateLabels,
    cfg: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    run,
  };
}

describe("Execution handlers i18n", () => {
  it("localizes Implement, EvaluateGate, RevisePr, PromoteRelease, and AdvanceParentProject in en", async () => {
    const dev = new vo.BranchName("develop"),
      lbl = (s: string) => new vo.LabelName(s),
      h = buildHarness(),
      enCfg = h.cfg.normalizeConfig({ locale: "en" }),
      issue: IssueContextDto = {
        repository: REPO,
        issueNumber: new vo.IssueNumber(303),
        state: "open",
        title: "Exec i18n",
        body: "## 1. Overview\nTest",
        labels: [lbl("AI"), lbl("impact:low"), lbl("severity:low")],
        status: vo.KanbanStatus.Ready,
        impact: vo.RiskImpact.Low,
        severity: vo.RiskSeverity.Low,
      },
      pr: PullRequestContextDto = {
        repository: REPO,
        pullRequestNumber: new vo.PullRequestNumber(401),
        linkedIssueNumber: issue.issueNumber,
        headBranch: new vo.BranchName("feature/issue-303"),
        baseBranch: dev,
        title: "feat",
        body: "Refs #303",
        labels: [lbl("AI"), lbl("auto-release:eligible")],
      },
      basePr = { pullRequest: pr, linkedIssue: issue, config: enCfg };

    const imp = await h.run(DI_TYPES.ImplementHandler, {
      issue,
      defaultBranch: dev,
      config: enCfg,
    });
    assert.equal(imp.success, true);
    assert.match(h.prBodies[0], /automatically implemented by Claude Code/);

    const hCi = buildHarness(true);
    await hCi.run(DI_TYPES.EvaluateGateHandler, basePr);
    assert.match(hCi.comments[0], /Gate 2 \(PR #401 CI quality check\) failed/);

    await h.run(DI_TYPES.EvaluateGateHandler, {
      ...basePr,
      numstatOutput: "5\t2\tsrc/a.ts",
      rawDiffOutput: "+ok",
    });
    assert.deepEqual(h.gateLabels, [true]);
    assert.match(h.comments.at(-1) ?? "", /\| Check \| Result \|/);

    const rev = {
      id: 1,
      state: "CHANGES_REQUESTED",
      body: "Fix",
      user: { login: "u" },
    };
    await h.run(DI_TYPES.RevisePrHandler, {
      ...basePr,
      prState: "open",
      reviews: [rev],
      inlineComments: [],
    });
    assert.match(h.comments.at(-1) ?? "", /PR #401 pushed with review fixes/);

    const noReb = {
      ...enCfg,
      guardrails: { ...enCfg.guardrails, autoRebaseOnConflict: false },
    };
    await h.run(DI_TYPES.PromoteReleaseHandler, {
      ...basePr,
      prState: "open",
      mergeable: false,
      defaultBranch: dev,
      config: noReb,
    });
    assert.match(h.comments.at(-1) ?? "", /Held auto-merge for PR #401/);

    await h.run(DI_TYPES.AdvanceParentProjectHandler, {
      repository: REPO,
      defaultBranch: dev,
      config: enCfg,
      hierarchy: {
        parent: {
          ...issue,
          issueNumber: new vo.IssueNumber(264),
          labels: [lbl("status:project")],
        },
        subIssues: [{ ...issue, labels: [lbl("status:release")] }],
        integrationBranch: new vo.BranchName("ai/project-264"),
      },
    });
    assert.match(h.prBodies.at(-1) ?? "", /Sub-issues integrated into/);
    assert.match(h.comments.at(-1) ?? "", /Integration PR Created/);
  });
});
