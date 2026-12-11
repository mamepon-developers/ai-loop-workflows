import "reflect-metadata";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { PatchArtifactDto } from "../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  resolveImplementArtifactPaths,
} from "../core/entities/utility/index.ts";
import {
  BranchName,
  CommitSha,
  IssueNumber,
  KanbanStatus,
  PullRequestNumber,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildThinkContainer,
  runWorkflowStage,
} from "../src/di.config.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import {
  parseWorkflowYaml,
  validateThreeJobWorkflowIsolation,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const BASE_SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);

describe("reusable-implementer.yml 3-job security isolation (#475)", () => {
  const reusableYaml = readFileSync(
    join(REPO_ROOT, ".github", "workflows", "reusable-implementer.yml"),
    "utf8",
  );
  const selfCallerYaml = readFileSync(
    join(REPO_ROOT, ".github", "workflows", "implementer.yml"),
    "utf8",
  );
  const starterCallerYaml = readFileSync(
    join(
      REPO_ROOT,
      "templates",
      "caller-repo",
      ".github",
      "workflows",
      "implementer.yml",
    ),
    "utf8",
  );
  const doc = parseWorkflowYaml(reusableYaml);

  it("defines prepare / think / apply jobs with zero isolation violations", () => {
    assert.deepEqual(Object.keys(doc.jobs ?? {}), [
      "prepare",
      "think",
      "apply",
    ]);
    assert.deepEqual(doc.jobs?.think?.needs, ["prepare"]);
    assert.deepEqual(doc.jobs?.apply?.needs, ["prepare", "think"]);
    assert.deepEqual(
      validateThreeJobWorkflowIsolation(doc, { allowOidcInThink: true }),
      [],
    );
  });

  it("enforces OIDC-only mode (a) on Think (contents: read + id-token: write, zero secrets, cache restore only) and documents it in README", () => {
    const think = doc.jobs?.think;
    assert.ok(think);
    assert.deepEqual(think.permissions, {
      contents: "read",
      "id-token": "write",
    });
    assert.deepEqual(doc.jobs?.prepare?.permissions, { contents: "read" });
    assert.deepEqual(doc.jobs?.apply?.permissions, { contents: "read" });

    // OIDC-only: ANTHROPIC_API_KEY is not even accepted as a workflow_call secret on reusable-implementer.yml
    const wfCallSecrets = (
      doc.on?.workflow_call as { secrets?: Record<string, unknown> } | undefined
    )?.secrets;
    assert.ok(wfCallSecrets);
    assert.equal("ANTHROPIC_API_KEY" in wfCallSecrets, false);
    for (const callerSrc of [selfCallerYaml, starterCallerYaml]) {
      const callerDoc = parseWorkflowYaml(callerSrc);
      const callJobSecrets = callerDoc.jobs?.["call-implementer"]?.secrets as
        | Record<string, unknown>
        | undefined;
      assert.ok(callJobSecrets);
      assert.equal("ANTHROPIC_API_KEY" in callJobSecrets, false);
    }

    // Think restores cache strictly via actions/cache/restore@v4 and uploads only patch + result JSON
    const cacheSteps = (think.steps ?? []).filter((s) =>
      (s.uses ?? "").startsWith("actions/cache"),
    );
    assert.equal(cacheSteps.length, 2);
    for (const s of cacheSteps) {
      assert.equal(s.uses, "actions/cache/restore@v4");
    }
    const uploadSteps = (think.steps ?? []).filter((s) =>
      (s.uses ?? "").startsWith("actions/upload-artifact@"),
    );
    assert.equal(uploadSteps.length, 1);
    const uploadedPaths = String(uploadSteps[0]?.with?.path ?? "");
    assert.match(uploadedPaths, /implement-patch\.json/);
    assert.match(uploadedPaths, /implement-think-result\.json/);

    const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    assert.match(readme, /reusable-implementer\.yml/);
    assert.match(readme, /OIDC 専用方式/);
  });

  it("restricts Apply to explicit named artifact downloads and invokes phase-specific stages across all 3 jobs", () => {
    const prepRun =
      (doc.jobs?.prepare?.steps ?? []).find((s) =>
        (s.run ?? "").includes("src/stages/"),
      )?.run ?? "";
    const thinkRun =
      (doc.jobs?.think?.steps ?? []).find((s) =>
        (s.run ?? "").includes("src/stages/implement-"),
      )?.run ?? "";
    const applyRun =
      (doc.jobs?.apply?.steps ?? []).find((s) =>
        (s.run ?? "").includes("src/stages/"),
      )?.run ?? "";

    assert.match(prepRun, /src\/stages\/implement-prepare\.ts/);
    assert.match(thinkRun, /src\/stages\/implement-think\.ts/);
    assert.match(applyRun, /src\/stages\/implement-apply\.ts/);

    const downloads = (doc.jobs?.apply?.steps ?? []).filter((s) =>
      (s.uses ?? "").startsWith("actions/download-artifact@"),
    );
    assert.equal(downloads.length, 2);
    const ghaExpr = (inner: string) => `${"$"}{{ ${inner} }}`;
    assert.deepEqual(
      downloads.map((d) => d.with?.name),
      [
        `implement-prepare-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
        `implement-think-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
      ],
    );
  });

  it("detects violations when Think leaks secrets/cache-save, Apply runs Claude, or Apply downloads unnamed artifacts", () => {
    const withThinkSecret = parseWorkflowYaml(`
jobs:
  prepare:
    permissions:
      contents: read
    steps:
      - run: echo ok
  think:
    permissions:
      contents: write
    steps:
      - uses: actions/cache@v4
        with:
          path: ~/.cache
          key: k
      - env:
          LEAK: \${{ secrets.GH_APP_PRIVATE_KEY }}
        run: echo bad
  apply:
    permissions:
      contents: read
    steps:
      - uses: actions/create-github-app-token@v2
      - uses: actions/download-artifact@v4
        with:
          path: /tmp/all
      - env:
          ANTHROPIC_FEDERATION_RULE_ID: fdrl_123
        run: node src/stages/implement-think.ts
`);
    const violations = validateThreeJobWorkflowIsolation(withThinkSecret);
    assert.ok(violations.some((v) => v.includes("contents: read")));
    assert.ok(violations.some((v) => v.includes("secrets.*")));
    assert.ok(violations.some((v) => v.includes("must not save cache")));
    assert.ok(
      violations.some((v) => v.includes("Anthropic/Claude environment")),
    );
    assert.ok(
      violations.some((v) =>
        v.includes("must not execute Claude or Think/monolithic stages"),
      ),
    );
    assert.ok(violations.some((v) => v.includes("explicit with.name")));
  });
});

describe("3-stage runtime pipeline (implement-prepare -> implement-think -> implement-apply)", () => {
  function configurePhaseContainer(
    kind: "prepare" | "think" | "apply",
    env: NodeJS.ProcessEnv,
    logs: {
      apiCalls: string[];
      claudeCalls: string[];
      shellCalls: string[];
      published: string[];
      statuses: KanbanStatus[];
      waitComments: string[];
    },
  ) {
    const c =
      kind === "think" ? buildThinkContainer(env) : buildApplyContainer(env);
    const repo = new RepositorySlug("mamepon-developers/toheros");
    c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue({
      repository: () => repo,
      runUrl: () =>
        "https://github.com/mamepon-developers/toheros/actions/runs/1",
      outputFilePath: () => env.GITHUB_OUTPUT,
      readEventPayload: () => null,
      resolveDefaultBranch: async () => {
        logs.apiCalls.push("resolveDefaultBranch");
        return new BranchName("develop");
      },
    });
    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      getIssue: async (_r: RepositorySlug, num: IssueNumber) => {
        logs.apiCalls.push(`getIssue:${num.getValue()}`);
        return {
          issueNumber: num,
          state: "open",
          title: "Three job implementer",
          body: "- [ ] Isolate jobs",
          labels: ["AI", "impact:low", "severity:low", "status:ready"],
          hasParent: false,
          subIssueCount: 0,
        };
      },
      listComments: async () => {
        logs.apiCalls.push("listComments");
        return [];
      },
      listEvents: async () => [],
      getHierarchy: async () => ({
        parent: null,
        subIssues: [],
        parentSubIssues: [],
      }),
    } as unknown as IClientIssueApi);
    c.rebind<IClientPullRequestApi>(
      DI_TYPES.ClientPullRequestApi,
    ).toConstantValue({
      findOpenByHead: async () => {
        logs.apiCalls.push("findOpenByHead");
        return null;
      },
      branchExists: async () => false,
    } as unknown as IClientPullRequestApi);
    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(raw: string) => JSON.parse(raw) as T,
      runAgent: async (o) => {
        logs.claudeCalls.push(`${kind}:agent:${o.promptFileName}`);
      },
      runJson: async <T>(o: { promptFileName: string }) => {
        logs.claudeCalls.push(`${kind}:json:${o.promptFileName}`);
        return {
          verified_indices: [0],
          unmet_required_indices: [],
        } as unknown as T;
      },
    });
    c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue({
      run: (cmd) => logs.shellCalls.push(`${kind}:run:${cmd}`),
      runUntrusted: (cmd) => logs.shellCalls.push(`${kind}:untrusted:${cmd}`),
      capture: () => "{}",
      setupPackageManager: () => logs.shellCalls.push(`${kind}:setupPM`),
      runQualityGates: () => logs.shellCalls.push(`${kind}:qualityGates`),
    });
    const samplePatch: PatchArtifactDto = {
      baseSha: CommitSha.of(BASE_SHA),
      patch:
        "diff --git a/src/demo.ts b/src/demo.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/demo.ts\n@@ -0,0 +1 @@\n+export const ok = 1;\n",
      changedFiles: ["src/demo.ts"],
      modeChanges: [
        { path: "src/demo.ts", oldMode: "000000", newMode: "100644" },
      ],
    };
    c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
      checkoutBranch: () => {},
      checkoutCommit: (sha, branch) => {
        logs.published.push(
          `checkoutCommit:${kind}:${branch}:${sha.getValue()}`,
        );
      },
      remoteBranchSha: () => null,
      diffAgainst: () => samplePatch.patch,
      changedFiles: () => ["src/demo.ts"],
      fetchBase: () => {},
      diffLastCommit: () => samplePatch.patch,
      changedFilesInLastCommit: () => ["src/demo.ts"],
      conflictedFiles: () => [],
      numstatAgainst: () => "1\t0\tsrc/demo.ts\n",
      hasUncommittedChanges: () => true,
      headSha: () => CommitSha.of(BASE_SHA),
      exportPatch: () => samplePatch,
    });
    if (c.isBound(DI_TYPES.GitPublisher)) {
      c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
        applyVerified: (_p, base) => {
          logs.published.push(`applyVerified:${base.getValue()}`);
          return CommitSha.of(NEW_SHA);
        },
        push: (b, rem) => {
          logs.published.push(
            `push:${b.getValue()}:${rem ? rem.getValue() : "-"}`,
          );
        },
        rebaseOnto: () => {
          throw new Error("unexpected rebaseOnto");
        },
      });
    }
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
      syncIssueLabels: async ({ status }: { status: KanbanStatus }) => {
        logs.statuses.push(status);
      },
    } as unknown as IKanbanPresenter);
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
      extractUncheckedChecklist: () => [{ index: 0, text: "Isolate jobs" }],
      applyVerifiedChecklist: () => "- [x] Isolate jobs",
      upsertPullRequestSection: (b: string, u: string) => `PR: ${u}\n\n${b}`,
      updateIssueBody: async () => {},
      postWaitComment: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        reason: string,
      ) => {
        logs.waitComments.push(reason);
      },
      postComment: async () => {},
    } as unknown as IIssuePresenter);
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue({
      clearAutoReleaseGateLabels: async () => {},
      setAutoReleaseGateLabel: async () => {},
      postComment: async () => {},
      renderIssuePr: () => ({ title: "feat: #475", body: "Refs #475" }),
      createOrUpdatePullRequest: async () => ({
        pullRequestNumber: new PullRequestNumber(609),
        htmlUrl: "https://github.com/mamepon-developers/toheros/pull/609",
      }),
      addLabels: async () => {},
      requestReviewers: async () => {},
      replyToReviewComment: async () => {},
      pushBranch: () => {},
    } as unknown as IPullRequestPresenter);
    return c;
  }

  it("executes prepare -> think (no GitPublisher, zero GitHub API calls) -> apply (zero Claude/shell, ignores stray files)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-3job-"));
    try {
      const outputFile = join(dir, "github-output.txt");
      writeFileSync(outputFile, "", "utf8");
      const logs = {
        apiCalls: [] as string[],
        claudeCalls: [] as string[],
        shellCalls: [] as string[],
        published: [] as string[],
        statuses: [] as KanbanStatus[],
        waitComments: [] as string[],
      };
      const baseEnv: NodeJS.ProcessEnv = {
        STAGE_ISSUE_NUMBER: String(new IssueNumber(475).getValue()),
        STAGE_ARTIFACT_DIR: dir,
        GITHUB_OUTPUT: outputFile,
      };

      // 1. Prepare
      const prepRes = await runWorkflowStage("implement-prepare", {
        env: baseEnv,
        container: configurePhaseContainer("prepare", baseEnv, logs),
      });
      assert.equal(prepRes.success, true);
      assert.match(readFileSync(outputFile, "utf8"), /outcome=ready/);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("prepare:")).length,
        0,
      );
      assert.equal(
        logs.shellCalls.filter((c) => c.startsWith("prepare:")).length,
        0,
      );

      // 2. Think (isolated buildThinkContainer: zero GitHub API calls, GitPublisher unbound)
      logs.apiCalls.length = 0;
      const thinkContainer = configurePhaseContainer("think", baseEnv, logs);
      assert.equal(thinkContainer.isBound(DI_TYPES.GitPublisher), false);
      const thinkRes = await runWorkflowStage("implement-think", {
        env: baseEnv,
        container: thinkContainer,
      });
      assert.equal(thinkRes.success, true);
      assert.deepEqual(logs.apiCalls, []);
      const paths = resolveImplementArtifactPaths(dir);
      assert.equal(existsSync(paths.patchPath), true);
      assert.equal(existsSync(paths.thinkResultPath), true);

      // Plant an unexpected stray file in artifactDir to verify Apply ignores non-whitelisted files
      writeFileSync(
        join(dir, "unexpected-extra.json"),
        "{ invalid json",
        "utf8",
      );

      // 3. Apply (zero Claude/quality-gate execution, verifies & publishes patch)
      const applyEnv: NodeJS.ProcessEnv = {
        ...baseEnv,
        STAGE_THINK_JOB_RESULT: "success",
      };
      const applyRes = await runWorkflowStage("implement-apply", {
        env: applyEnv,
        container: configurePhaseContainer("apply", applyEnv, logs),
      });
      assert.equal(applyRes.success, true);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.equal(
        logs.shellCalls.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.ok(logs.published.includes(`applyVerified:${BASE_SHA}`));
      assert.ok(logs.published.includes("push:feature/issue-475:-"));
      assert.deepEqual(logs.statuses, [
        KanbanStatus.InProgress,
        KanbanStatus.InReview,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("escalates Issue to Wait without commit or push when Think job fails before producing artifacts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-3job-fail-"));
    try {
      const logs = {
        apiCalls: [] as string[],
        claudeCalls: [] as string[],
        shellCalls: [] as string[],
        published: [] as string[],
        statuses: [] as KanbanStatus[],
        waitComments: [] as string[],
      };
      const baseEnv: NodeJS.ProcessEnv = {
        STAGE_ISSUE_NUMBER: "475",
        STAGE_ARTIFACT_DIR: dir,
      };
      await runWorkflowStage("implement-prepare", {
        env: baseEnv,
        container: configurePhaseContainer("prepare", baseEnv, logs),
      });

      const applyEnv: NodeJS.ProcessEnv = {
        ...baseEnv,
        STAGE_THINK_JOB_RESULT: "failure",
      };
      const exitCodes: number[] = [];
      const applyRes = await runWorkflowStage("implement-apply", {
        env: applyEnv,
        container: configurePhaseContainer("apply", applyEnv, logs),
        logError: () => {},
        exitFn: (code) => exitCodes.push(code),
      });
      assert.equal(applyRes.success, false);
      assert.deepEqual(exitCodes, [1]);
      assert.deepEqual(logs.published, []);
      assert.deepEqual(logs.statuses, [
        KanbanStatus.InProgress,
        KanbanStatus.Wait,
      ]);
      assert.equal(logs.waitComments.length, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
