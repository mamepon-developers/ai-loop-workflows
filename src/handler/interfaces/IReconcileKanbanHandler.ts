import type {
  AiLoopConfigDto,
  BoardIssueSnapshotDto,
  KanbanReconcileModeDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  IssueNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type { IssueEventInputDto } from "../../logic/interfaces/IKanbanLogic.ts";
import type { AdvanceParentProjectContextDto } from "./IAdvanceParentProjectHandler.ts";

export interface ReconcileCandidateInputDto extends BoardIssueSnapshotDto {
  readonly boardStatusOptionName: string;
  readonly boardStatusUpdatedAt?: string;
  readonly issueEvents?: readonly IssueEventInputDto[];
  /** @deprecated Ignored: board -> label reverse sync (and the parent advance it triggered) was removed. */
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
}

export interface ReconcileKanbanContextDto {
  readonly repository: RepositorySlug;
  readonly config: AiLoopConfigDto;
  readonly candidates: readonly ReconcileCandidateInputDto[];
  /** @deprecated Mode is ignored (always label -> board); any value only disables the in-flight grace window. */
  readonly reconcileModeOverride?: KanbanReconcileModeDto | null;
  readonly dryRun?: boolean;
  readonly nowMs?: number;
  readonly loadIssueEvents?: (
    issueNumber: IssueNumber,
  ) => Promise<readonly IssueEventInputDto[]>;
  /** @deprecated Ignored: board -> label reverse sync was removed. */
  readonly loadParentAdvanceContext?: (
    issueNumber: IssueNumber,
  ) => Promise<AdvanceParentProjectContextDto | null>;
}

export interface ReconcileKanbanResultDto {
  /** @deprecated Always 0: board -> label reverse sync was removed. */
  readonly updatedBoardToLabel: number;
  readonly updatedLabelToBoard: number;
  readonly dryRun: boolean;
}

export interface IReconcileKanbanHandler {
  handle(
    context: ReconcileKanbanContextDto,
  ): Promise<LogicResult<ReconcileKanbanResultDto>>;
}
