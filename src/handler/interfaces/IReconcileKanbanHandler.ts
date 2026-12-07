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
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
}

export interface ReconcileKanbanContextDto {
  readonly repository: RepositorySlug;
  readonly config: AiLoopConfigDto;
  readonly candidates: readonly ReconcileCandidateInputDto[];
  readonly reconcileModeOverride?: KanbanReconcileModeDto | null;
  readonly dryRun?: boolean;
  readonly nowMs?: number;
  readonly loadIssueEvents?: (
    issueNumber: IssueNumber,
  ) => Promise<readonly IssueEventInputDto[]>;
  readonly loadParentAdvanceContext?: (
    issueNumber: IssueNumber,
  ) => Promise<AdvanceParentProjectContextDto | null>;
}

export interface ReconcileKanbanResultDto {
  readonly updatedBoardToLabel: number;
  readonly updatedLabelToBoard: number;
  readonly dryRun: boolean;
}

export interface IReconcileKanbanHandler {
  handle(
    context: ReconcileKanbanContextDto,
  ): Promise<LogicResult<ReconcileKanbanResultDto>>;
}
