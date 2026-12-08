import { inject, injectable } from "inversify";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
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
  ) {}

  async handle(
    ctx: ReconcileKanbanContextDto,
  ): Promise<LogicResult<ReconcileKanbanResultDto>> {
    // Labels are the single source of truth: drift is only resolved label -> board.
    // `reconcileMode` is deprecated and ignored; a manual override only disables the grace window.
    const graceMs = ctx.reconcileModeOverride ? 0 : IN_FLIGHT_GRACE_MS;
    const dryRun = Boolean(ctx.dryRun);
    let updatedLabelToBoard = 0;

    for (const item of ctx.candidates) {
      if (item.state !== "open") continue;
      const pre = this.kanbanLogic.evaluateKanbanDriftItem({
        issueNumber: item.issueNumber,
        issueState: item.state,
        currentLabels: item.labels,
        boardStatusOptionName: item.boardStatusOptionName,
        statuses: ctx.config.board.statuses,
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
        statuses: ctx.config.board.statuses,
        graceMs,
        nowMs: ctx.nowMs,
      });
      if (dec.direction === "none" || !dec.targetStatus || dryRun) continue;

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
    return ok(ErrorCode.Success, {
      updatedBoardToLabel: 0,
      updatedLabelToBoard,
      dryRun,
    });
  }
}
