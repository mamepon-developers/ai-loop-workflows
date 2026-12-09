import type {
  ClientBranchCreateResultDto,
  ClientCreatePullRequestInputDto,
  ClientCreatePullRequestResultDto,
  ClientIssueCommentDto,
  ClientPullRequestDto,
  ClientPullRequestRefDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  ClientUpdatePullRequestInputDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface IClientPullRequestApi {
  branchExists(
    repository: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean>;
  createBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<ClientBranchCreateResultDto>;
  findOpenByHead(
    repository: RepositorySlug,
    headBranch: BranchName,
    baseBranch?: BranchName,
  ): Promise<ClientPullRequestRefDto | null>;
  get(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestDto>;
  listReviews(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestReviewDto[]>;
  listReviewComments(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientReviewCommentDto[]>;
  listComments(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientIssueCommentDto[]>;
  createComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    body: string,
  ): Promise<void>;
  create(
    repository: RepositorySlug,
    input: ClientCreatePullRequestInputDto,
  ): Promise<ClientCreatePullRequestResultDto>;
  update(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    input: ClientUpdatePullRequestInputDto,
  ): Promise<ClientPullRequestRefDto>;
  requestReviewers(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    reviewers: readonly string[],
  ): Promise<void>;
  replyToReviewComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commentId: number,
    body: string,
  ): Promise<void>;
  squashMerge(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commitTitle?: string,
  ): Promise<void>;
}
