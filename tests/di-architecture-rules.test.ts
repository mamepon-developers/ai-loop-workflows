import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { ErrorCode, ok } from "../core/entities/errors/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IGitHubContextLoader } from "../src/router/interfaces/IGitHubContextLoader.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
} from "../src/router/interfaces/IWorkflowRouter.ts";

const collectTsFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? collectTsFiles(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );
const extractImports = (src: string): string[] =>
  [
    ...src.matchAll(
      /(?:from|import)\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
    ),
  ]
    .map((m) => (m[1] ?? m[2] ?? "").trim())
    .filter(Boolean);

describe("Inversify DI Composition Root (di.config.ts) & 6-layer architecture constraints", () => {
  it("resolves IWorkflowRouter and all Handler / Logic / Repository / Presenter / Core tokens in singleton scope", () => {
    const container = createContainer({});
    const tokens = [
      DI_TYPES.TemplateRenderer,
      DI_TYPES.GitHubHttpClient,
      DI_TYPES.ShellExecutor,
      DI_TYPES.ConfigLogic,
      DI_TYPES.BranchLogic,
      DI_TYPES.CacheLogic,
      DI_TYPES.DiffGuardrailLogic,
      DI_TYPES.RiskLogic,
      DI_TYPES.KanbanLogic,
      DI_TYPES.ProjectLogic,
      DI_TYPES.PrMergeLogic,
      DI_TYPES.OidcAuthProvider,
      DI_TYPES.ClaudeRepository,
      DI_TYPES.IssuePresenter,
      DI_TYPES.PullRequestPresenter,
      DI_TYPES.KanbanPresenter,
      DI_TYPES.ActionOutputPresenter,
      DI_TYPES.AdvanceParentProjectHandler,
      DI_TYPES.SyncKanbanHandler,
      DI_TYPES.ReconcileKanbanHandler,
      DI_TYPES.ResolveCacheHandler,
      DI_TYPES.DecomposeProjectHandler,
      DI_TYPES.WriteSpecHandler,
      DI_TYPES.EvaluateGateHandler,
      DI_TYPES.ImplementHandler,
      DI_TYPES.RevisePrHandler,
      DI_TYPES.PromoteReleaseHandler,
      DI_TYPES.DeployAndDiscoverHandler,
      DI_TYPES.GitHubContextLoader,
      DI_TYPES.WorkflowRouter,
    ] as const;
    for (const token of tokens) {
      const a = container.get<unknown>(token),
        b = container.get<unknown>(token);
      assert.ok(a, `Expected binding for ${String(token)}`);
      assert.equal(a, b, `Expected singleton scope for ${String(token)}`);
    }
  });

  it("dispatches all 10 workflow stages via IWorkflowRouter and rejects unknown stages", async () => {
    const container = createContainer({}),
      dispatched: string[] = [];
    container
      .rebind<IGitHubContextLoader>(DI_TYPES.GitHubContextLoader)
      .toConstantValue({
        loadSyncKanbanContext: async () => ({ tag: "sync-kanban" }) as never,
        loadReconcileKanbanContext: async () =>
          ({ tag: "reconcile-kanban" }) as never,
        loadResolveCacheContext: async () =>
          ({ tag: "resolve-cache" }) as never,
        loadDecomposeProjectContext: async () =>
          ({ tag: "decompose-project" }) as never,
        loadWriteSpecContext: async () => ({ tag: "write-spec" }) as never,
        loadImplementContext: async () => ({ tag: "implement" }) as never,
        loadEvaluateGateContext: async () =>
          ({ tag: "evaluate-gate" }) as never,
        loadRevisePrContext: async () => ({ tag: "revise-pr" }) as never,
        loadPromoteReleaseContext: async () =>
          ({ tag: "promote-release" }) as never,
        loadDeployAndDiscoverContext: async () =>
          ({ tag: "deploy-and-discover" }) as never,
      });
    for (const token of [
      DI_TYPES.SyncKanbanHandler,
      DI_TYPES.ReconcileKanbanHandler,
      DI_TYPES.ResolveCacheHandler,
      DI_TYPES.DecomposeProjectHandler,
      DI_TYPES.WriteSpecHandler,
      DI_TYPES.ImplementHandler,
      DI_TYPES.EvaluateGateHandler,
      DI_TYPES.RevisePrHandler,
      DI_TYPES.PromoteReleaseHandler,
      DI_TYPES.DeployAndDiscoverHandler,
    ] as const) {
      container.rebind(token).toConstantValue({
        handle: async (ctx: { tag: string }) => {
          dispatched.push(ctx.tag);
          return ok(ErrorCode.Success, ctx.tag);
        },
      });
    }
    const router = container.get<IWorkflowRouter>(DI_TYPES.WorkflowRouter);
    for (const stage of WORKFLOW_STAGES) {
      const res = await router.run(stage);
      assert.equal(res.success && res.data === stage, true);
    }
    assert.deepEqual(dispatched, [...WORKFLOW_STAGES]);
    const unknown = await router.run("non-existent-stage");
    assert.equal(
      !unknown.success && unknown.code === ErrorCode.ValidationError,
      true,
    );
  });

  it("enforces layer import direction and forbids direct concrete implement/* imports outside di.config.ts", () => {
    const repoRoot = resolve(import.meta.dirname, ".."),
      coreRoot = join(repoRoot, "core"),
      srcRoot = join(repoRoot, "src");
    for (const file of collectTsFiles(coreRoot))
      for (const spec of extractImports(readFileSync(file, "utf8"))) {
        if (spec.startsWith("."))
          assert.equal(
            resolve(dirname(file), spec).startsWith(`${srcRoot}/`),
            false,
            `core -> src forbidden: ${file} -> ${spec}`,
          );
      }
    for (const file of collectTsFiles(join(srcRoot, "logic")))
      for (const spec of extractImports(readFileSync(file, "utf8"))) {
        assert.doesNotMatch(
          spec,
          /^(?:node:|fs$|child_process$|http$|https$|net$|os$)/,
          `I/O import forbidden in logic: ${file} -> ${spec}`,
        );
        assert.doesNotMatch(
          spec,
          /\/(?:router|handler|presenter|repository|stages|policies|types)\//,
          `Cross-layer import forbidden in logic: ${file} -> ${spec}`,
        );
      }
    for (const layer of [
      "router",
      "handler",
      "presenter",
      "repository",
    ] as const)
      for (const file of collectTsFiles(join(srcRoot, layer))) {
        for (const spec of extractImports(readFileSync(file, "utf8"))) {
          assert.doesNotMatch(
            spec,
            /\/implement\//,
            `Direct concrete implement/* import forbidden in ${layer}: ${file} -> ${spec}`,
          );
          assert.doesNotMatch(
            spec,
            /\/(?:stages|policies|types)\//,
            `Legacy import forbidden in ${layer}: ${file} -> ${spec}`,
          );
        }
      }
  });
});
