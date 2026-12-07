import { inject, injectable } from "inversify";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IAdvanceParentProjectHandler } from "../interfaces/IAdvanceParentProjectHandler.ts";
import type {
  IReconcileKanbanHandler,
  ReconcileKanbanContextDto,
  ReconcileKanbanResultDto,
} from "../interfaces/IReconcileKanbanHandler.ts";

const IN_FLIGHT_GRACE_MS = 45_000;

@injectable()
export class ReconcileKanbanHandler implements IReconcileKanbanHandler {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.AdvanceParentProjectHandler)
    private readonly advanceParentHandler: IAdvanceParentProjectHandler,
  ) {}

  async handle(
    ctx: ReconcileKanbanContextDto,
  ): Promise<LogicResult<ReconcileKanbanResultDto>> {
    const mode = ctx.reconcileModeOverride ?? ctx.config.board.reconcileMode;
    const graceMs = ctx.reconcileModeOverride ? 0 : IN_FLIGHT_GRACE_MS;
    const dryRun = Boolean(ctx.dryRun);
    let updatedBoardToLabel = 0,
      updatedLabelToBoard = 0;

    for (const item of ctx.candidates) {
      if (item.state !== "open") continue;
      const pre = this.kanbanLogic.evaluateKanbanDriftItem({
        issueNumber: item.issueNumber,
        issueState: item.state,
        currentLabels: item.labels,
        boardStatusOptionName: item.boardStatusOptionName,
        boardStatusUpdatedAt: item.boardStatusUpdatedAt,
        statuses: ctx.config.board.statuses,
        reconcileMode: mode,
        graceMs: 0,
        nowMs: ctx.nowMs,
      });
      if (pre.direction === "none") continue;

      const events =
        item.issueEvents ??
        (ctx.loadIssueEvents
          ? await ctx.loadIssueEvents(item.issueNumber)
          : []);
      const dec = this.kanbanLogic.evaluateKanbanDriftItem({
        issueNumber: item.issueNumber,
        issueState: item.state,
        currentLabels: item.labels,
        issueEvents: events,
        boardStatusOptionName: item.boardStatusOptionName,
        boardStatusUpdatedAt: item.boardStatusUpdatedAt,
        statuses: ctx.config.board.statuses,
        reconcileMode: mode,
        graceMs,
        nowMs: ctx.nowMs,
      });
      if (dec.direction === "none" || !dec.targetStatus || dryRun) continue;

      if (dec.direction === "board_to_label") {
        const changed = await this.kanbanPresenter.applyExclusiveStatusLabel(
          ctx.repository,
          item.issueNumber,
          item.labels,
          dec.targetStatus,
        );
        if (changed) {
          updatedBoardToLabel += 1;
          if (dec.targetStatus.equals(KanbanStatus.Release)) {
            const advCtx =
              item.parentAdvanceContext ??
              (ctx.loadParentAdvanceContext
                ? await ctx.loadParentAdvanceContext(item.issueNumber)
                : null);
            if (advCtx) await this.advanceParentHandler.handle(advCtx);
          }
        }
      } else {
        const { impact, severity } = this.riskLogic.extractRiskFromLabels(
          item.labels,
        );
        await this.kanbanPresenter.syncIssueKanban({
          repository: ctx.repository,
          issueNumber: item.issueNumber,
          board: ctx.config.board,
          status: dec.targetStatus,
          impact,
          severity,
        });
        updatedLabelToBoard += 1;
      }
    }
    return ok(ErrorCode.Success, {
      updatedBoardToLabel,
      updatedLabelToBoard,
      dryRun,
    });
  }
}
