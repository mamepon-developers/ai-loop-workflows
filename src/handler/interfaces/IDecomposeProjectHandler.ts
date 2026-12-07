import type {
  AiLoopConfigDto,
  IssueContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  IssueNumber,
} from "../../../core/entities/vo/index.ts";
import type {
  IssueCommentInputDto,
  IssueEventInputDto,
} from "../../logic/interfaces/IKanbanLogic.ts";

export type DecomposeProjectContextDto = {
  readonly issue: IssueContextDto;
  readonly issueNodeId?: string;
  readonly config: AiLoopConfigDto;
  readonly defaultBranch: BranchName;
  readonly issueEvents?: readonly IssueEventInputDto[];
  readonly issueComments?: readonly IssueCommentInputDto[];
  readonly hasParent?: boolean;
  readonly existingSubIssueCount?: number;
  readonly runUrl?: string;
  readonly reloadParentBody?: () => Promise<string>;
};
export type DecomposeProjectResultDto = {
  readonly outcome: "skipped" | "escalated_wait" | "decomposed";
  readonly createdChildNumbers: readonly IssueNumber[];
  readonly integrationBranch: BranchName | null;
};
export interface IDecomposeProjectHandler {
  handle(
    context: DecomposeProjectContextDto,
  ): Promise<LogicResult<DecomposeProjectResultDto>>;
}
