import { inject, injectable } from "inversify";
import {
  LABEL_PREFIX_STATUS,
  LABEL_STATUS_RELEASE,
} from "../../../core/entities/constants/index.ts";
import type {
  AdvanceParentProjectContextDto,
  SyncKanbanResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import type { IssueNumber } from "../../../core/entities/vo/index.ts";
import {
  AdvanceParentProjectActionVo,
  FlagVo,
  KanbanStatus,
  LabelName,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IAdvanceParentProjectHandler } from "../interfaces/IAdvanceParentProjectHandler.ts";
import type {
  ISyncKanbanHandler,
  SyncKanbanContextDto,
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
        synced: new FlagVo(false),
        status: null,
        advancedParent: new FlagVo(false),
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
    if (intent.status?.equals(KanbanStatus.Release)) {
      const parentCtx =
        ctx.parentAdvanceContext ??
        (ctx.loadParentAdvanceContext
          ? await ctx.loadParentAdvanceContext()
          : null);
      if (parentCtx) {
        const adv = await this.advanceParentHandler.handle(
          this.overlayReleasedChild(parentCtx, ctx.issue.issueNumber),
        );
        advancedParent = Boolean(
          adv.success &&
            adv.data?.action.equals(
              AdvanceParentProjectActionVo.OpenedIntegrationPr,
            ),
        );
      }
    }
    return ok(ErrorCode.Success, {
      synced: new FlagVo(true),
      status: intent.status,
      advancedParent: new FlagVo(advancedParent),
    });
  }

  /** Treats the just-synced child as `status:release` even if the hierarchy snapshot is stale. */
  private overlayReleasedChild(
    parentCtx: AdvanceParentProjectContextDto,
    childNumber: IssueNumber,
  ): AdvanceParentProjectContextDto {
    const h = parentCtx.hierarchy;
    if (!h) return parentCtx;
    return {
      ...parentCtx,
      hierarchy: {
        ...h,
        subIssues: h.subIssues.map((s) =>
          s.issueNumber.equals(childNumber)
            ? {
                ...s,
                labels: [
                  ...s.labels.filter(
                    (l) => !l.getValue().startsWith(LABEL_PREFIX_STATUS),
                  ),
                  new LabelName(LABEL_STATUS_RELEASE),
                ],
                status: KanbanStatus.Release,
              }
            : s,
        ),
      },
    };
  }
}
