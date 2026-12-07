import { inject, injectable } from "inversify";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IAdvanceParentProjectHandler } from "../interfaces/IAdvanceParentProjectHandler.ts";
import type {
  ISyncKanbanHandler,
  SyncKanbanContextDto,
  SyncKanbanResultDto,
} from "../interfaces/ISyncKanbanHandler.ts";

@injectable()
export class SyncKanbanHandler implements ISyncKanbanHandler {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.AdvanceParentProjectHandler)
    private readonly advanceParentHandler: IAdvanceParentProjectHandler,
  ) {}

  async handle(
    ctx: SyncKanbanContextDto,
  ): Promise<LogicResult<SyncKanbanResultDto>> {
    const intent = this.kanbanLogic.resolveKanbanSyncIntent({
      eventAction: ctx.eventAction,
      triggerLabel: ctx.triggerLabel,
      currentLabels: ctx.issue.labels,
      issueEvents: ctx.issueEvents,
      hasParent: ctx.hasParent,
      subIssueCount: ctx.subIssueCount,
    });
    if (!intent.shouldSync)
      return ok(ErrorCode.Success, {
        synced: false,
        status: null,
        advancedParent: false,
      });

    await this.kanbanPresenter.syncIssueKanban({
      repository: ctx.issue.repository,
      issueNumber: ctx.issue.issueNumber,
      board: ctx.config.board,
      status: intent.status,
      impact: intent.impact,
      severity: intent.severity,
    });

    let advancedParent = false;
    if (
      intent.status?.equals(KanbanStatus.Release) &&
      ctx.parentAdvanceContext
    ) {
      const adv = await this.advanceParentHandler.handle(
        ctx.parentAdvanceContext,
      );
      advancedParent = Boolean(
        adv.success && adv.data?.action === "opened_integration_pr",
      );
    }
    return ok(ErrorCode.Success, {
      synced: true,
      status: intent.status,
      advancedParent,
    });
  }
}
