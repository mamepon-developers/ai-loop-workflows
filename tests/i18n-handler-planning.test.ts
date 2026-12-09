import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/ai-loop-workflows");

function buildHarness(claudeOut: unknown, failShell = false) {
  const c = createContainer({}),
    bodies: string[] = [],
    comments: string[] = [];
  let n = 400;
  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncIssueLabels: async () => {},
    syncIssueKanban: async () => ({ projectItemId: "P1" }),
  });
  c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
    addLabels: async () => {},
  });
  c.rebind(DI_TYPES.ClientPullRequestApi).toConstantValue({
    createBranchFromBase: async () => "created",
  });
  c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
    updateBody: async (_r: unknown, _i: unknown, b: string) =>
      void bodies.push(b),
    createComment: async (_r: unknown, _i: unknown, b: string) =>
      void comments.push(b),
    create: async (_r: unknown, inp: { title: string }) => ({
      id: ++n,
      nodeId: `N_${n}`,
      issueNumber: new vo.IssueNumber(n),
      htmlUrl: `https://e/${n}`,
      title: inp.title,
    }),
    linkSubIssue: async () => {},
    close: async () => {},
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>() => claudeOut as T,
    runAgent: async () => {},
  });
  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: () => {
        if (failShell) throw new Error("fail");
      },
      captureFn: () => "",
    }),
  );
  return {
    bodies,
    comments,
    cfg: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    spec: c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler),
    dec: c.get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler),
    dep: c.get<IDeployAndDiscoverHandler>(DI_TYPES.DeployAndDiscoverHandler),
  };
}

describe("Planning handlers i18n", () => {
  it("localizes WriteSpec, DecomposeProject, and DeployAndDiscover in English", async () => {
    const h = buildHarness({ impact: "Low", severity: "Low", overview: "EN" }),
      enCfg = h.cfg.normalizeConfig({ language: "English" }),
      issue: IssueContextDto = {
        repository: REPO,
        issueNumber: new vo.IssueNumber(302),
        state: "open",
        title: "EN spec",
        body: "",
        labels: [new vo.LabelName("AI"), new vo.LabelName("status:backlog")],
        status: vo.KanbanStatus.Backlog,
        impact: null,
        severity: null,
      };
    const res = await h.spec.handle({
      eventAction: "labeled",
      issue,
      config: enCfg,
    });
    assert.equal(res.success && res.data?.outcome, "written");
    assert.match(h.bodies[0], /## 1\. Overview[\s\S]*pass without errors\./);

    const hB = buildHarness({
      impact: "Low",
      severity: "Low",
      needs_human_decision: true,
    });
    await hB.spec.handle({ eventAction: "labeled", issue, config: enCfg });
    assert.match(hB.comments[0], /Human decision required/);

    const hD = buildHarness({
      decomposition_summary: "1 task",
      tasks: [
        { title: "cfg", impact: "Low", severity: "Low", ai_eligible: false },
      ],
    });
    const parent: IssueContextDto = {
      ...issue,
      issueNumber: new vo.IssueNumber(264),
      body: "Parent",
      labels: [new vo.LabelName("AI"), new vo.LabelName("status:project")],
      status: vo.KanbanStatus.Project,
    };
    const dec = await hD.dec.handle({
      issue: parent,
      defaultBranch: new vo.BranchName("develop"),
      config: enCfg,
    });
    assert.equal(dec.success && dec.data?.outcome, "decomposed");
    assert.match(
      hD.bodies[0],
      /\*\*Parent Project\*\*: #264[\s\S]*Human-handled task/,
    );
    assert.match(
      hD.bodies[1],
      /## Decomposed Sub-issues[\s\S]*Integration branch:/,
    );
    assert.match(hD.comments[0], /Project Task Decomposition Complete/);

    const tgt = [{ issueNumber: new vo.IssueNumber(302), isAiTask: true }],
      baseDep = {
        repository: REPO,
        releaseTargets: tgt,
        openAiBacklogCount: 0,
        recentIssueTitles: [],
      },
      enLoopOff = enCfg;
    const hOk = buildHarness({});
    await hOk.dep.handle({
      ...baseDep,
      config: { ...enLoopOff, loop: { ...enLoopOff.loop, enabled: false } },
    });
    assert.match(hOk.comments[0], /smoke health check succeeded/);

    const hErr = buildHarness({}, true);
    await hErr.dep.handle({
      ...baseDep,
      config: { ...enCfg, commands: { ...enCfg.commands, smokeTest: "run" } },
      runUrl: "https://e/run/9",
    });
    assert.match(hErr.comments[0], /run log: https:\/\/e\/run\/9/);
  });
});
