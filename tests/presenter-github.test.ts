import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type { BoardConfigDto } from "../core/entities/dto/index.ts";
import type {
  IGitHubHttpClient,
  IShellExecutor,
  ITemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  ShellExecutor,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  BranchName,
  IssueNumber,
  KanbanStatus,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { ActionOutputPresenter } from "../src/presenter/implement/ActionOutputPresenter.ts";
import { IssuePresenter } from "../src/presenter/implement/IssuePresenter.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import { PullRequestPresenter } from "../src/presenter/implement/PullRequestPresenter.ts";
import type { IActionOutputPresenter } from "../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";

const BOARD: BoardConfigDto = {
  owner: "mamepon-developers",
  projectNumber: 1,
  fields: { status: "Status", impact: "Impact", severity: "Severity" },
  statuses: {
    project: "Project",
    backlog: "Backlog",
    ready: "Ready",
    inprogress: "InProgress",
    inreview: "InReview",
    release: "Release",
    done: "Done",
    wait: "Wait",
  },
};

describe("Presenter layer (Kanban / Issue / PullRequest / ActionOutput)", () => {
  it("keeps src/presenter/ free of router / handler / repository / logic / legacy dependencies and cross-implement imports", () => {
    const presRoot = join(import.meta.dirname, "..", "src", "presenter");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(presRoot, sub))) {
        const src = readFileSync(join(presRoot, sub, f), "utf8");
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(router|handler|repository|logic|stages|policies|types)\//,
          f,
        );
        if (sub === "implement")
          assert.doesNotMatch(
            src,
            /from\s+["']\.\/[A-Za-z]+Presenter\.ts["']/,
            f,
          );
      }
  });

  it("syncs exclusive labels & Projects v2 fields, formats PR/Issue Markdown, and writes GITHUB_OUTPUT", async () => {
    const restCalls: Array<{ path: string; method: string; body?: unknown }> =
        [],
      gqlCalls: string[] = [],
      shellCmds: string[] = [];
    const mockHttp: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        restCalls.push({ path, method, body });
        if (path.includes("/labels/") && method === "GET")
          throw new Error("404");
        if (path.endsWith("/issues/160") && method === "GET")
          return {
            node_id: "I_160",
            labels: [{ name: "status:ready" }, { name: "AI" }],
          } as T;
        if (path.endsWith("/issues/180") && method === "GET")
          return {
            labels: [{ name: "auto-release:blocked" }, { name: "AI" }],
          } as T;
        return {} as T;
      },
      async graphql<T>(query: string): Promise<T> {
        gqlCalls.push(query);
        if (query.includes("projectsV2"))
          return {
            repository: {
              projectsV2: {
                nodes: [
                  {
                    id: "PVT_1",
                    number: 1,
                    closed: false,
                    fields: {
                      nodes: [
                        {
                          id: "F_ST",
                          name: "Status",
                          options: [{ id: "O_REL", name: "Release" }],
                        },
                      ],
                    },
                  },
                ],
              },
            },
          } as T;
        if (query.includes("addProjectV2ItemById"))
          return { addProjectV2ItemById: { item: { id: "PVTI_1" } } } as T;
        return {} as T;
      },
    };
    const c = new Container();
    c.bind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient).toConstantValue(
      mockHttp,
    );
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: (cmd) => {
          shellCmds.push(cmd);
        },
      }),
    );
    for (const [t, impl] of [
      [DI_TYPES.ClientLabelApi, GitHubLabelApi],
      [DI_TYPES.ClientIssueApi, GitHubIssueApi],
      [DI_TYPES.KanbanPresenter, KanbanPresenter],
      [DI_TYPES.IssuePresenter, IssuePresenter],
      [DI_TYPES.PullRequestPresenter, PullRequestPresenter],
      [DI_TYPES.ActionOutputPresenter, ActionOutputPresenter],
    ] as const)
      c.bind(t)
        .to(impl as never)
        .inSingletonScope();

    const repo = new RepositorySlug("mamepon-developers/ai-loop-workflows"),
      issueNum = new IssueNumber(160);
    const syncRes = await c
      .get<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
      .syncIssueKanban({
        repository: repo,
        issueNumber: issueNum,
        board: BOARD,
        status: KanbanStatus.Release,
        impact: RiskImpact.Low,
        severity: RiskSeverity.Low,
      });
    assert.equal(
      syncRes.projectItemId === "PVTI_1" &&
        restCalls.some(
          (r) =>
            r.method === "DELETE" && r.path.endsWith("/labels/status%3Aready"),
        ) &&
        !restCalls.some((r) => r.path.includes("/pulls")) &&
        gqlCalls.some((q) => q.includes("updateProjectV2ItemFieldValue")),
      true,
    );

    const prPres = c.get<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter),
      renderedPr = prPres.renderIssuePr({
        issueNumber: issueNum,
        issueTitle: 'feat: presenter "$test"',
        headBranch: new BranchName("feature/issue-160"),
        baseBranch: new BranchName("feature/base-issue-152"),
        parentProjectIssueNumber: new IssueNumber(152),
      });
    assert.equal(renderedPr.title, "feat: feat: presenter test (#160)");
    assert.match(renderedPr.body, /Refs #160[\s\S]*親 Project #152/);
    const projPr = prPres.renderProjectIntegrationPr({
      parentIssueNumber: new IssueNumber(152),
      parentTitle: "6-Layer DIP",
      parentBody: "## 1. 概要・目的\nDIP architecture",
      subIssues: [
        { number: 160, title: "Presenter" },
        { number: 154, title: "VO" },
      ],
      headBranch: new BranchName("feature/base-issue-152"),
      baseBranch: new BranchName("develop"),
    });
    assert.match(
      projPr.body,
      /Closes #152[\s\S]*DIP architecture[\s\S]*- #154 VO\n- #160 Presenter/,
    );
    prPres.pushBranch(new BranchName("feature/issue-160"), {
      forceWithLease: true,
    });
    assert.match(
      shellCmds[0],
      /git push --force-with-lease -u origin 'feature\/issue-160'/,
    );
    await prPres.setAutoReleaseGateLabel(
      repo,
      new PullRequestNumber(180),
      true,
    );
    assert.deepEqual(
      (restCalls.at(-1)?.body as { labels?: string[] } | undefined)?.labels,
      ["AI", "auto-release:eligible"],
    );

    const issuePres = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
      withPr = issuePres.upsertPullRequestSection(
        "## Spec\n- [ ] item 1",
        "https://github.com/o/r/pull/180",
      );
    assert.equal(
      issuePres.extractUncheckedChecklist(withPr).length === 1 &&
        /- \[x\] item 1/.test(issuePres.applyVerifiedChecklist(withPr, [0])),
      true,
    );

    const dir = mkdtempSync(join(tmpdir(), "pres-out-"));
    try {
      const outPath = join(dir, "output.txt");
      c.get<IActionOutputPresenter>(
        DI_TYPES.ActionOutputPresenter,
      ).writeOutputs({ "pm-enabled": "true", "pm-paths": "/a\n/b" }, outPath);
      assert.match(
        readFileSync(outPath, "utf8"),
        /pm-enabled=true\npm-paths<<__AI_LOOP_EOF__\n\/a\n\/b\n__AI_LOOP_EOF__\n/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
