import type {
  AiLoopConfigDto,
  ClientIssueCommentDto,
  ClientIssueEventDto,
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementReviewResumeDto,
  ImplementStageContextDto,
  ImplementThinkOutputDto,
  IssueContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  GitAuthorVo,
  IssueNumber,
  LabelName,
  TextVo,
} from "../../../core/entities/vo/index.ts";
export type ImplementContextDto = {
  readonly issue: IssueContextDto;
  readonly config: AiLoopConfigDto;
  readonly defaultBranch: BranchName;
  readonly parentIssueNumber?: IssueNumber | null;
  readonly parentLabels?: readonly (LabelName | string)[];
  readonly parentEvents?: readonly ClientIssueEventDto[];
  readonly projectBranchExists?: boolean;
  readonly issueComments?: readonly ClientIssueCommentDto[];
  readonly commitAuthor?: GitAuthorVo;
  readonly runUrl?: string;
  readonly cwd?: string;
  readonly repoRoot?: string;
  readonly artifactDir?: string;
  readonly reloadIssueBody?: () => Promise<string>;
  readonly detectReviewResume?: (
    workingBranch: BranchName,
  ) => Promise<ImplementReviewResumeDto | null>;
};
export interface IImplementThinkHandler {
  think(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>>;
}
export interface IImplementApplyHandler {
  apply(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>>;
  failThink?(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<ImplementResultDto>>;
}
export interface IImplementHandler
  extends IImplementThinkHandler,
    IImplementApplyHandler {
  prepare(
    context: ImplementContextDto,
  ): Promise<LogicResult<ImplementPrepareDto>>;
  handle(
    context: ImplementContextDto,
  ): Promise<LogicResult<ImplementResultDto>>;
}
