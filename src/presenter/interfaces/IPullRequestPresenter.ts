import type {
  ClientCreatePullRequestResultDto,
  IssuePrRenderInputDto,
  ProjectIntegrationPrRenderInputDto,
  RenderedPullRequestDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BodyVo,
  BranchName,
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TitleVo,
} from "../../../core/entities/vo/index.ts";
export interface IPullRequestPresenter {
  renderTitle(
    template: TitleVo | string | null | undefined,
    variables: {
      readonly ISSUE_NUMBER: number;
      readonly ISSUE_TITLE: string;
      readonly HEAD_BRANCH?: string;
      readonly BASE_BRANCH?: string;
    },
    fallbackTemplate: string,
  ): string;
  ensureLinkedIssueReference(
    body: string,
    issueNumber: IssueNumber,
    keyword?: "Refs" | "Closes",
    issueKeyPrefix?: string,
  ): string;
  renderIssuePr(
    input: IssuePrRenderInputDto,
    locale?: SupportedLocale,
  ): RenderedPullRequestDto;
  renderProjectIntegrationPr(
    input: ProjectIntegrationPrRenderInputDto,
    locale?: SupportedLocale,
  ): RenderedPullRequestDto;
  createRemoteBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<{ readonly created: boolean }>;
  pushBranch(
    branch: BranchName,
    options?: { readonly forceWithLease?: boolean; readonly cwd?: string },
  ): void;
  createOrUpdatePullRequest(
    repository: RepositorySlug,
    input: {
      readonly headBranch: BranchName;
      readonly baseBranch: BranchName;
      readonly title: TitleVo | string;
      readonly body: BodyVo | string;
      readonly skipExistingLookup?: boolean;
    },
  ): Promise<ClientCreatePullRequestResultDto>;
  requestReviewers(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    reviewers: readonly string[],
  ): Promise<void>;
  setAutoReleaseGateLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    eligible: boolean,
  ): Promise<void>;
  clearAutoReleaseGateLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void>;
  postComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    body: string,
  ): Promise<void>;
  addLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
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
