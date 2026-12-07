import type {
  AiLoopConfigDto,
  IssueContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { KanbanStatus } from "../../../core/entities/vo/index.ts";
import type {
  IssueCommentInputDto,
  IssueEventInputDto,
} from "../../logic/interfaces/IKanbanLogic.ts";

export type WriteSpecContextDto = {
  readonly issue: IssueContextDto;
  readonly config: AiLoopConfigDto;
  readonly eventAction: string;
  readonly issueEvents?: readonly IssueEventInputDto[];
  readonly issueComments?: readonly IssueCommentInputDto[];
  readonly hasParent?: boolean;
  readonly subIssueCount?: number;
  readonly boardStatusOptionName?: string | null;
  readonly reloadLatestState?: () => Promise<{
    readonly issue: IssueContextDto;
    readonly hasParent: boolean;
    readonly subIssueCount: number;
    readonly issueEvents?: readonly IssueEventInputDto[];
    readonly boardStatusOptionName?: string | null;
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
