import type {
  AiLoopConfigDto,
  IssueContextDto,
  PatchArtifactDto,
  ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  CommitSha,
  IssueNumber,
  LabelName,
  PullRequestNumber,
} from "../../../core/entities/vo/index.ts";
import type {
  IssueCommentInputDto,
  IssueEventInputDto,
} from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  PullRequestInlineCommentInputDto,
  PullRequestReviewInputDto,
  RevisionReplyDto,
} from "../../logic/interfaces/IPrMergeLogic.ts";
export type ImplementReviewResumeDto = {
  readonly pullRequestNumber: PullRequestNumber;
  readonly targetReview: PullRequestReviewInputDto;
  readonly inlineComments: readonly PullRequestInlineCommentInputDto[];
  readonly reviewFeedbackMarkdown: string;
  readonly iteration: number;
};
export type ImplementContextDto = {
  readonly issue: IssueContextDto;
  readonly config: AiLoopConfigDto;
  readonly defaultBranch: BranchName;
  readonly parentIssueNumber?: IssueNumber | null;
  readonly parentLabels?: readonly (LabelName | string)[];
  readonly parentEvents?: readonly IssueEventInputDto[];
  readonly projectBranchExists?: boolean;
  readonly issueComments?: readonly IssueCommentInputDto[];
  readonly commitAuthor?: { readonly name: string; readonly email: string };
  readonly runUrl?: string;
  readonly cwd?: string;
  readonly repoRoot?: string;
  readonly artifactDir?: string;
  readonly reloadIssueBody?: () => Promise<string>;
  readonly detectReviewResume?: (
    workingBranch: BranchName,
  ) => Promise<ImplementReviewResumeDto | null>;
};
export type ImplementPrepareDto = {
  readonly outcome: "skipped" | "escalated_wait" | "ready";
  readonly workingBranch: BranchName | null;
  readonly baseBranch: BranchName | null;
  readonly isProjectBranch: boolean;
  readonly lockKey: string;
  readonly baseSha: CommitSha | null;
  readonly expectedRemote: CommitSha | null;
  readonly resume: ImplementReviewResumeDto | null;
  readonly resumeDiff: string;
  readonly currentIssueBody: string;
  readonly pullRequestNumber?: PullRequestNumber | null;
  readonly contextJson: string;
};
export type ImplementRevisionSummaryDto = {
  readonly summary: string;
  readonly replies: readonly RevisionReplyDto[];
};
export type ImplementThinkOutputDto = {
  readonly artifact: PatchArtifactDto;
  readonly thinkResult: ThinkResultDto;
  readonly resultJson: string;
  readonly verifiedChecklistIndices?: readonly number[];
  readonly unmetRequiredIndices?: readonly number[];
  readonly qualityGateErrorMessage?: string | null;
  readonly agentErrorMessage?: string | null;
  readonly revisionSummary?: ImplementRevisionSummaryDto | null;
};
export type ImplementResultDto = {
  readonly outcome: "skipped" | "escalated_wait" | "implemented";
  readonly pullRequestNumber: PullRequestNumber | null;
  readonly workingBranch: BranchName | null;
  readonly baseBranch: BranchName | null;
  readonly resumedFromWait?: boolean;
  readonly commitSha?: CommitSha;
};
export interface IImplementThinkHandler {
  think(
    context: ImplementContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>>;
}
export interface IImplementApplyHandler {
  apply(
    context: ImplementContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>>;
  failThink?(
    context: ImplementContextDto,
    prepared: ImplementPrepareDto,
    reason: string,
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
