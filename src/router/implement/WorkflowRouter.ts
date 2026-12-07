import { inject, injectable } from "inversify";
import {
  ErrorCode,
  fail,
  type LogicResult,
} from "../../../core/entities/errors/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDecomposeProjectHandler } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IEvaluateGateHandler } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type { IImplementHandler } from "../../handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { IReconcileKanbanHandler } from "../../handler/interfaces/IReconcileKanbanHandler.ts";
import type { IResolveCacheHandler } from "../../handler/interfaces/IResolveCacheHandler.ts";
import type { IRevisePrHandler } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { ISyncKanbanHandler } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { IWriteSpecHandler } from "../../handler/interfaces/IWriteSpecHandler.ts";
import type { IGitHubContextLoader } from "../interfaces/IGitHubContextLoader.ts";
import type {
  IWorkflowRouter,
  WorkflowStageName,
} from "../interfaces/IWorkflowRouter.ts";

@injectable()
export class WorkflowRouter implements IWorkflowRouter {
  constructor(
    @inject(DI_TYPES.GitHubContextLoader)
    private readonly loader: IGitHubContextLoader,
    @inject(DI_TYPES.SyncKanbanHandler)
    private readonly syncKanban: ISyncKanbanHandler,
    @inject(DI_TYPES.ReconcileKanbanHandler)
    private readonly reconcileKanban: IReconcileKanbanHandler,
    @inject(DI_TYPES.ResolveCacheHandler)
    private readonly resolveCache: IResolveCacheHandler,
    @inject(DI_TYPES.DecomposeProjectHandler)
    private readonly decomposeProject: IDecomposeProjectHandler,
    @inject(DI_TYPES.WriteSpecHandler)
    private readonly writeSpec: IWriteSpecHandler,
    @inject(DI_TYPES.ImplementHandler)
    private readonly implement: IImplementHandler,
    @inject(DI_TYPES.EvaluateGateHandler)
    private readonly evaluateGate: IEvaluateGateHandler,
    @inject(DI_TYPES.RevisePrHandler)
    private readonly revisePr: IRevisePrHandler,
    @inject(DI_TYPES.PromoteReleaseHandler)
    private readonly promoteRelease: IPromoteReleaseHandler,
    @inject(DI_TYPES.DeployAndDiscoverHandler)
    private readonly deployAndDiscover: IDeployAndDiscoverHandler,
  ) {}
  async run(stage: WorkflowStageName | string): Promise<LogicResult<unknown>> {
    switch (stage) {
      case "sync-kanban":
        return this.syncKanban.handle(
          await this.loader.loadSyncKanbanContext(),
        );
      case "reconcile-kanban":
        return this.reconcileKanban.handle(
          await this.loader.loadReconcileKanbanContext(),
        );
      case "resolve-cache":
        return this.resolveCache.handle(
          await this.loader.loadResolveCacheContext(),
        );
      case "decompose-project":
        return this.decomposeProject.handle(
          await this.loader.loadDecomposeProjectContext(),
        );
      case "write-spec":
        return this.writeSpec.handle(await this.loader.loadWriteSpecContext());
      case "implement":
        return this.implement.handle(await this.loader.loadImplementContext());
      case "evaluate-gate":
        return this.evaluateGate.handle(
          await this.loader.loadEvaluateGateContext(),
        );
      case "revise-pr":
        return this.revisePr.handle(await this.loader.loadRevisePrContext());
      case "promote-release":
        return this.promoteRelease.handle(
          await this.loader.loadPromoteReleaseContext(),
        );
      case "deploy-and-discover":
        return this.deployAndDiscover.handle(
          await this.loader.loadDeployAndDiscoverContext(),
        );
      default:
        return fail(
          ErrorCode.ValidationError,
          `Unknown workflow stage: "${stage}"`,
        );
    }
  }
}
