import { inject, injectable, optional } from "inversify";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAutoMergeGate3Handler } from "../../handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IDecomposeProjectHandler } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IEvaluateGateHandler } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type { IImplementHandler } from "../../handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { IResolveCacheHandler } from "../../handler/interfaces/IResolveCacheHandler.ts";
import type { IRevisePrHandler } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { ISyncKanbanHandler } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { IWriteSpecHandler } from "../../handler/interfaces/IWriteSpecHandler.ts";
import type { IActionOutputPresenter } from "../../presenter/interfaces/IActionOutputPresenter.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IWorkflowContextLoader } from "../interfaces/IWorkflowContextLoader.ts";
import type {
  IWorkflowRouter,
  WorkflowStageName,
} from "../interfaces/IWorkflowRouter.ts";

@injectable()
export class WorkflowRouter implements IWorkflowRouter {
  constructor(
    @inject(DI_TYPES.WorkflowContextLoader)
    private readonly loader: IWorkflowContextLoader,
    @inject(DI_TYPES.SyncKanbanHandler)
    private readonly syncKanban: ISyncKanbanHandler,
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
    @inject(DI_TYPES.AutoMergeGate3Handler)
    private readonly autoMergeGate3: IAutoMergeGate3Handler,
    @inject(DI_TYPES.DeployAndDiscoverHandler)
    private readonly deployAndDiscover: IDeployAndDiscoverHandler,
    @inject(DI_TYPES.ActionOutputPresenter)
    @optional()
    private readonly actionOutputs?: IActionOutputPresenter,
    @inject(DI_TYPES.GitWorkspace)
    @optional()
    private readonly git?: IGitWorkspace,
  ) {}
  /** 外部ユーザーのレビューで起動された場合は何もせず正常終了する（多層防御: ワークフローの if: 条件と併用）。 */
  private skipUntrusted(
    stage: string,
    reason: string,
  ): LogicResult<{ outcome: "skipped_untrusted"; reason: string }> {
    console.warn(`[${stage}] ${reason}`);
    return ok(ErrorCode.Success, { outcome: "skipped_untrusted", reason });
  }
  async run(stage: WorkflowStageName | string): Promise<LogicResult<unknown>> {
    switch (stage) {
      case "sync-kanban":
        return this.syncKanban.handle(
          await this.loader.loadSyncKanbanContext(),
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
      case "implement-prepare": {
        const res = await this.implement.prepare(
          await this.loader.loadImplementContext(),
        );
        if (res.success && res.data?.outcome) {
          this.actionOutputs?.writeOutputs({ outcome: res.data.outcome });
        }
        return res;
      }
      case "implement-think": {
        const { context, prepared } =
          await this.loader.loadImplementThinkInput();
        if (prepared.baseSha?.isValid() && this.git?.checkoutCommit) {
          this.git.checkoutCommit(
            prepared.baseSha,
            prepared.workingBranch?.getValue() ?? null,
            { cwd: context.cwd },
          );
        }
        return this.implement.think(context, prepared);
      }
      case "implement-apply": {
        const input = await this.loader.loadImplementApplyInput();
        if (!input.thought) {
          const reason = input.thinkFailedReason ?? "Think stage failed.";
          if (this.implement.failThink)
            return this.implement.failThink(
              input.context,
              input.prepared,
              reason,
            );
          return fail(ErrorCode.ExternalServiceError, reason);
        }
        return this.implement.apply(
          input.context,
          input.prepared,
          input.thought,
        );
      }
      case "evaluate-gate":
        return this.evaluateGate.handle(
          await this.loader.loadEvaluateGateContext(),
        );
      case "revise-pr": {
        const rejected = this.loader.rejectUntrustedReviewTrigger();
        if (rejected) return this.skipUntrusted(stage, rejected);
        return this.revisePr.handle(await this.loader.loadRevisePrContext());
      }
      case "revise-pr-prepare": {
        const rejected = this.loader.rejectUntrustedReviewTrigger();
        if (rejected) {
          this.actionOutputs?.writeOutputs({ outcome: "skipped_untrusted" });
          return this.skipUntrusted(stage, rejected);
        }
        const res = await this.revisePr.prepare(
          await this.loader.loadRevisePrContext(),
        );
        if (res.success && res.data?.outcome) {
          this.actionOutputs?.writeOutputs({ outcome: res.data.outcome });
        }
        return res;
      }
      case "revise-pr-think": {
        const { context, prepared } =
          await this.loader.loadRevisePrThinkInput();
        if (prepared.expectedRemote?.isValid() && this.git?.checkoutCommit) {
          this.git.checkoutCommit(
            prepared.expectedRemote,
            context.pullRequest.headBranch.getValue(),
            { cwd: context.cwd },
          );
        }
        return this.revisePr.think(context, prepared);
      }
      case "revise-pr-apply": {
        const input = await this.loader.loadRevisePrApplyInput();
        if (!input.patch) {
          const reason = input.thinkFailedReason ?? "Think stage failed.";
          if (this.revisePr.failThink)
            return this.revisePr.failThink(input.context, reason);
          return fail(ErrorCode.ExternalServiceError, reason);
        }
        return this.revisePr.apply(input.context, input.prepared, input.patch);
      }
      case "promote-release": {
        const rejected = this.loader.rejectUntrustedReviewTrigger();
        if (rejected) return this.skipUntrusted(stage, rejected);
        return this.promoteRelease.handle(
          await this.loader.loadPromoteReleaseContext(),
        );
      }
      case "promote-release-prepare": {
        const rejected = this.loader.rejectUntrustedReviewTrigger();
        if (rejected) {
          this.actionOutputs?.writeOutputs({ outcome: "skipped_untrusted" });
          return this.skipUntrusted(stage, rejected);
        }
        const res = await this.promoteRelease.prepare(
          await this.loader.loadPromoteReleaseContext(),
        );
        if (res.success && res.data?.outcome) {
          this.actionOutputs?.writeOutputs({ outcome: res.data.outcome });
        }
        return res;
      }
      case "promote-release-think": {
        const { context, prepared } =
          await this.loader.loadPromoteReleaseThinkInput();
        return this.promoteRelease.think(context, prepared);
      }
      case "promote-release-apply": {
        const input = await this.loader.loadPromoteReleaseApplyInput();
        if (!input.patch) {
          const reason = input.thinkFailedReason ?? "Think stage failed.";
          if (this.promoteRelease.failThink)
            return this.promoteRelease.failThink(
              input.context,
              input.prepared,
              reason,
            );
          return fail(ErrorCode.ExternalServiceError, reason);
        }
        return this.promoteRelease.apply(
          input.context,
          input.prepared,
          input.patch,
        );
      }
      case "auto-merge-gate3": {
        const rejected = await this.loader.rejectUntrustedLabelTrigger();
        if (rejected) return this.skipUntrusted(stage, rejected);
        return this.autoMergeGate3.handle(
          await this.loader.loadAutoMergeGate3Context(),
        );
      }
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
