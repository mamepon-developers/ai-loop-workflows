import type {
  AiLoopConfigDto,
  ClientIssueCommentDto,
  ClientIssueEventDto,
  IssueContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { KanbanStatus } from "../../../core/entities/vo/index.ts";

export type WriteSpecContextDto = {
  readonly issue: IssueContextDto;
  readonly config: AiLoopConfigDto;
  readonly eventAction: string;
  readonly issueEvents?: readonly ClientIssueEventDto[];
  readonly issueComments?: readonly ClientIssueCommentDto[];
  readonly hasParent?: boolean;
  readonly subIssueCount?: number;
  readonly reloadLatestState?: () => Promise<{
    readonly issue: IssueContextDto;
    readonly hasParent: boolean;
    readonly subIssueCount: number;
    readonly issueEvents?: readonly ClientIssueEventDto[];
  }>;
};
export type WriteSpecResultDto = {
  readonly outcome: "skipped" | "deferred_blank_human_decision" | "written";
  readonly status: KanbanStatus | null;
};
export interface IWriteSpecHandler {
  handle(
    context: WriteSpecContextDto,
  ): Promise<LogicResult<WriteSpecResultDto>>;
}
