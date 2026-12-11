import "reflect-metadata";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter } from "node:path";
import { Container } from "inversify";
import {
  CLAUDE_CLI_CACHE_DIR_SUFFIX,
  CLAUDE_CODE_NPM_PACKAGE,
} from "../core/entities/constants/index.ts";
import type { LogicResult } from "../core/entities/errors/index.ts";
import {
  GitHubHttpClient,
  type IGitHubHttpClient,
  type IShellExecutor,
  type ITemplateRenderer,
  ShellExecutor,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import { GitHubActionsRunContext } from "./client/implement/GitHubActionsRunContext.ts";
import { GitHubIssueApi } from "./client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "./client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "./client/implement/GitHubProjectBoardApi.ts";
import { GitHubPullRequestApi } from "./client/implement/GitHubPullRequestApi.ts";
import { DI_TYPES } from "./DITypes.ts";
import { AdvanceParentProjectHandler } from "./handler/implement/AdvanceParentProjectHandler.ts";
import { DecomposeProjectHandler } from "./handler/implement/DecomposeProjectHandler.ts";
import { DeployAndDiscoverHandler } from "./handler/implement/DeployAndDiscoverHandler.ts";
import { EvaluateGateHandler } from "./handler/implement/EvaluateGateHandler.ts";
import { ImplementApplyHandler } from "./handler/implement/ImplementApplyHandler.ts";
import { ImplementHandler } from "./handler/implement/ImplementHandler.ts";
import { ImplementThinkHandler } from "./handler/implement/ImplementThinkHandler.ts";
import { PromoteReleaseHandler } from "./handler/implement/PromoteReleaseHandler.ts";
import { ResolveCacheHandler } from "./handler/implement/ResolveCacheHandler.ts";
import { RevisePrHandler } from "./handler/implement/RevisePrHandler.ts";
import { SyncKanbanHandler } from "./handler/implement/SyncKanbanHandler.ts";
import { WriteSpecHandler } from "./handler/implement/WriteSpecHandler.ts";
import { BranchLogic } from "./logic/implement/BranchLogic.ts";
import { CacheLogic } from "./logic/implement/CacheLogic.ts";
import { ConfigLogic } from "./logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "./logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "./logic/implement/KanbanLogic.ts";
import { PatchVerificationLogic } from "./logic/implement/PatchVerificationLogic.ts";
import { PrMergeLogic } from "./logic/implement/PrMergeLogic.ts";
import { ProjectLogic } from "./logic/implement/ProjectLogic.ts";
import { RiskLogic } from "./logic/implement/RiskLogic.ts";
import type { ICacheLogic } from "./logic/interfaces/ICacheLogic.ts";
import { ActionOutputPresenter } from "./presenter/implement/ActionOutputPresenter.ts";
import { IssuePresenter } from "./presenter/implement/IssuePresenter.ts";
import { KanbanPresenter } from "./presenter/implement/KanbanPresenter.ts";
import { PullRequestPresenter } from "./presenter/implement/PullRequestPresenter.ts";
import type { ClaudeCliSetupFn } from "./repository/dto/InternalClaudeInvocationDto.ts";
import { ClaudeRepositoryImpl } from "./repository/implement/ClaudeRepositoryImpl.ts";
import { OidcAuthProviderImpl } from "./repository/implement/OidcAuthProviderImpl.ts";
import { WorkflowContextLoader } from "./router/implement/WorkflowContextLoader.ts";
import { WorkflowRouter } from "./router/implement/WorkflowRouter.ts";
import type {
  IWorkflowRouter,
  WorkflowStageName,
} from "./router/interfaces/IWorkflowRouter.ts";
import { GitPublisher } from "./workspace/implement/GitPublisher.ts";
import { GitWorkspace } from "./workspace/implement/GitWorkspace.ts";

/**
 * Builds the lazy Claude Code CLI setup: detects `claude` on PATH, plans via
 * `ICacheLogic.planClaudeCliInstall`, installs when needed and prepends the bin dir to `PATH`.
 * The cache prefix honours `AI_LOOP_CLAUDE_CLI_PREFIX` (passed by `reusable-*.yml`) first, then the
 * legacy `CLAUDE_CLI_CACHE_PREFIX`. `pathEnv` stays `process.env` because the OIDC auth env is built from it.
 */
export function createClaudeCliSetup(
  cacheLogic: ICacheLogic,
  shell: IShellExecutor,
  env: NodeJS.ProcessEnv = process.env,
  fileExists: (path: string) => boolean = existsSync,
  pathEnv: NodeJS.ProcessEnv = process.env,
): ClaudeCliSetupFn {
  return () => {
    const prefix = (
      env.AI_LOOP_CLAUDE_CLI_PREFIX ??
      env.CLAUDE_CLI_CACHE_PREFIX ??
      `${homedir()}${CLAUDE_CLI_CACHE_DIR_SUFFIX}`
    ).trim();
    let claudeOnPath = false;
    try {
      claudeOnPath = Boolean(shell.capture("command -v claude"));
    } catch {
      claudeOnPath = false;
    }
    const plan = cacheLogic.planClaudeCliInstall({
      claudeOnPath,
      prefix,
      cachedBinaryExists: Boolean(prefix && fileExists(`${prefix}/bin/claude`)),
      packageName: CLAUDE_CODE_NPM_PACKAGE,
    });
    if (plan.action === "install") shell.run(plan.command);
    if (
      "binDir" in plan &&
      plan.binDir &&
      !(pathEnv.PATH ?? "").split(delimiter).includes(plan.binDir)
    )
      pathEnv.PATH = `${plan.binDir}${delimiter}${pathEnv.PATH ?? ""}`;
  };
}

/**
 * Composition Root: sole file binding interfaces (`DI_TYPES`) to `@injectable()` concrete implementations.
 * 共通バインド。IGitWorkspace / IGitPublisher / PatchVerificationLogic は含まない。
 */
export function buildBaseContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  const container = new Container();
  let http: GitHubHttpClient | null = null;
  const getHttp = (): GitHubHttpClient =>
    (http ??= new GitHubHttpClient(env.GH_TOKEN || env.PROJECT_PAT || ""));
  container.bind<NodeJS.ProcessEnv>(DI_TYPES.ProcessEnv).toConstantValue(env);
  container
    .bind<string>(DI_TYPES.ActionOutputPath)
    .toConstantValue(env.GITHUB_OUTPUT ?? "");
  container
    .bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer)
    .toDynamicValue(() => new TemplateRenderer())
    .inSingletonScope();
  container
    .bind<IShellExecutor>(DI_TYPES.ShellExecutor)
    .toDynamicValue(() => new ShellExecutor())
    .inSingletonScope();
  container
    .bind<ClaudeCliSetupFn>(DI_TYPES.ClaudeCliSetup)
    .toDynamicValue((ctx) =>
      createClaudeCliSetup(
        ctx.container.get<ICacheLogic>(DI_TYPES.CacheLogic),
        ctx.container.get<IShellExecutor>(DI_TYPES.ShellExecutor),
        env,
      ),
    )
    .inSingletonScope();
  container.bind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient).toConstantValue({
    rest: (p, i) => getHttp().rest(p, i),
    graphql: (q, v, h) => getHttp().graphql(q, v, h),
  });
  for (const [token, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.CacheLogic, CacheLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.ProjectLogic, ProjectLogic],
    [DI_TYPES.PrMergeLogic, PrMergeLogic],
    [DI_TYPES.OidcAuthProvider, OidcAuthProviderImpl],
    [DI_TYPES.ClaudeRepository, ClaudeRepositoryImpl],
    [DI_TYPES.ClientLabelApi, GitHubLabelApi],
    [DI_TYPES.ClientIssueApi, GitHubIssueApi],
    [DI_TYPES.ClientPullRequestApi, GitHubPullRequestApi],
    [DI_TYPES.ClientBoardApi, GitHubProjectBoardApi],
    [DI_TYPES.ClientRunContext, GitHubActionsRunContext],
    [DI_TYPES.KanbanPresenter, KanbanPresenter],
    [DI_TYPES.IssuePresenter, IssuePresenter],
    [DI_TYPES.PullRequestPresenter, PullRequestPresenter],
    [DI_TYPES.ActionOutputPresenter, ActionOutputPresenter],
    [DI_TYPES.AdvanceParentProjectHandler, AdvanceParentProjectHandler],
    [DI_TYPES.SyncKanbanHandler, SyncKanbanHandler],
    [DI_TYPES.ResolveCacheHandler, ResolveCacheHandler],
    [DI_TYPES.DecomposeProjectHandler, DecomposeProjectHandler],
    [DI_TYPES.WriteSpecHandler, WriteSpecHandler],
    [DI_TYPES.EvaluateGateHandler, EvaluateGateHandler],
    [DI_TYPES.ImplementHandler, ImplementHandler],
    [DI_TYPES.RevisePrHandler, RevisePrHandler],
    [DI_TYPES.PromoteReleaseHandler, PromoteReleaseHandler],
    [DI_TYPES.DeployAndDiscoverHandler, DeployAndDiscoverHandler],
    [DI_TYPES.WorkflowContextLoader, WorkflowContextLoader],
    [DI_TYPES.WorkflowRouter, WorkflowRouter],
  ] as const)
    container
      .bind(token)
      .to(impl as never)
      .inSingletonScope();
  return container;
}

const bindSingletons = (
  container: Container,
  pairs: ReadonlyArray<readonly [symbol, unknown]>,
): Container => {
  for (const [token, impl] of pairs)
    container
      .bind(token)
      .to(impl as never)
      .inSingletonScope();
  return container;
};

/** Think 用: 読み取り専用の IGitWorkspace のみ。IGitPublisher は登録しない（push 不可）。 */
export function buildThinkContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return bindSingletons(buildBaseContainer(env), [
    [DI_TYPES.GitWorkspace, GitWorkspace],
    [DI_TYPES.ImplementThinkHandler, ImplementThinkHandler],
  ]);
}

/** Apply 用: Think の構成に IGitPublisher と PatchVerificationLogic を追加する。 */
export function buildApplyContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return bindSingletons(buildThinkContainer(env), [
    [DI_TYPES.GitPublisher, GitPublisher],
    [DI_TYPES.PatchVerificationLogic, PatchVerificationLogic],
    [DI_TYPES.ImplementApplyHandler, ImplementApplyHandler],
  ]);
}

/** 互換用: 従来の 1 ジョブ構成（Think + Apply の全バインド）。 */
export function buildLegacyContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return buildApplyContainer(env);
}

/** 既存呼び出し互換: 統合コンテナを返す。 */
export function createContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return buildLegacyContainer(env);
}

export type RunWorkflowStageOptions = {
  env?: NodeJS.ProcessEnv;
  container?: Container;
  logError?: (message: string) => void;
  exitFn?: (code: number) => void;
};

/**
 * Composition Root entrypoint for executing a named workflow stage.
 * Resolves `IWorkflowRouter` from the DI container, dispatches `stage`,
 * and logs + exits with status `1` on failure.
 */
export async function runWorkflowStage(
  stage: WorkflowStageName,
  options: RunWorkflowStageOptions = {},
): Promise<LogicResult<unknown>> {
  const env = options.env ?? process.env;
  const isThinkStage =
    stage === "implement-think" ||
    stage === "revise-pr-think" ||
    stage === "promote-release-think";
  const container =
    options.container ??
    (isThinkStage ? buildThinkContainer(env) : createContainer(env));
  const res = await container
    .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
    .run(stage);
  if (!res.success) {
    (options.logError ?? console.error)(
      `[${stage}] ${res.message ?? res.code}`,
    );
    (options.exitFn ?? process.exit)(1);
  }
  return res;
}
