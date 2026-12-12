import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  ClientIssueEventDto,
  IssueContextDto,
  SyncKanbanResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface SyncKanbanContextDto {
  readonly issue: IssueContextDto;
  readonly config: AiLoopConfigDto;
  readonly eventAction: string;
  readonly triggerLabel?: string;
  readonly issueEvents?: readonly ClientIssueEventDto[];
  readonly hasParent?: boolean;
  readonly subIssueCount?: number;
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  /** Lazily resolves the parent Project context after the Kanban sync (only when reaching Release). */
  readonly loadParentAdvanceContext?: () => Promise<AdvanceParentProjectContextDto | null>;
}

export interface ISyncKanbanHandler {
  handle(
    context: SyncKanbanContextDto,
  ): Promise<LogicResult<SyncKanbanResultDto>>;
}
