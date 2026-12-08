import type {
  AiLoopConfigDto,
  IssueContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { KanbanStatus } from "../../../core/entities/vo/index.ts";
import type { IssueEventInputDto } from "../../logic/interfaces/IKanbanLogic.ts";
import type { AdvanceParentProjectContextDto } from "./IAdvanceParentProjectHandler.ts";

export interface SyncKanbanContextDto {
  readonly issue: IssueContextDto;
  readonly config: AiLoopConfigDto;
  readonly eventAction: string;
  readonly triggerLabel?: string;
  readonly issueEvents?: readonly IssueEventInputDto[];
  readonly hasParent?: boolean;
  readonly subIssueCount?: number;
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  /** Lazily resolves the parent Project context after the Kanban sync (only when reaching Release). */
  readonly loadParentAdvanceContext?: () => Promise<AdvanceParentProjectContextDto | null>;
}

export interface SyncKanbanResultDto {
  readonly synced: boolean;
  readonly status: KanbanStatus | null;
  readonly advancedParent: boolean;
}

export interface ISyncKanbanHandler {
  handle(
    context: SyncKanbanContextDto,
  ): Promise<LogicResult<SyncKanbanResultDto>>;
}
