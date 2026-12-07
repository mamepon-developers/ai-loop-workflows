import type {
  AiLoopConfigDto,
  GitHubItemStateDto,
  IssueContextDto,
  PullRequestContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { IssueCommentInputDto } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  PullRequestInlineCommentInputDto,
  PullRequestReviewInputDto,
} from "../../logic/interfaces/IPrMergeLogic.ts";
export type RevisePrContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly prState: GitHubItemStateDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly linkedIssueComments?: readonly IssueCommentInputDto[];
  readonly config: AiLoopConfigDto;
  readonly reviews: readonly (PullRequestReviewInputDto & {
    readonly html_url?: string | null;
  })[];
  readonly inlineComments: readonly (PullRequestInlineCommentInputDto & {
    readonly in_reply_to_id?: number | null;
  })[];
  readonly targetReviewId?: number | null;
  readonly commitAuthor?: { readonly name: string; readonly email: string };
  readonly runUrl?: string;
  readonly cwd?: string;
};
export type RevisePrResultDto = {
  readonly outcome: "skipped" | "escalated_wait" | "revised";
  readonly iteration: number;
};
export interface IRevisePrHandler {
  handle(context: RevisePrContextDto): Promise<LogicResult<RevisePrResultDto>>;
}
