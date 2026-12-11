import type { PullRequestTemplateDto } from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BranchName,
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TemplatePathVo,
  TitleVo,
} from "../../../core/entities/vo/index.ts";
export type PullRequestTemplateInputDto =
  | Partial<PullRequestTemplateDto>
  | {
      readonly titleTemplate?: TitleVo | string;
      readonly bodyTemplatePath?: TemplatePathVo | string;
    };
export type CreatedPullRequestDto = {
  readonly pullRequestNumber: PullRequestNumber;
  readonly htmlUrl: string;
  readonly created?: boolean;
};
export type ProjectIntegrationPrRenderInputDto = {
  readonly parentIssueNumber: IssueNumber;
  readonly parentTitle: string;
  readonly parentBody?: string | null;
  readonly subIssues: ReadonlyArray<{
    readonly number: number;
    readonly title?: string | null;
  }>;
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly template?: PullRequestTemplateInputDto;
  readonly repoRoot?: string;
  readonly locale?: SupportedLocale;
  readonly issueKeyPrefix?: string;
};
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
    input: {
      readonly issueNumber: IssueNumber;
      readonly issueTitle: string;
      readonly headBranch: BranchName;
      readonly baseBranch: BranchName;
      readonly parentProjectIssueNumber?: IssueNumber | null;
      readonly template?: PullRequestTemplateInputDto;
      readonly repoRoot?: string;
      readonly locale?: SupportedLocale;
      readonly issueKeyPrefix?: string;
    },
    locale?: SupportedLocale,
  ): { readonly title: string; readonly body: string };
  renderProjectIntegrationPr(
    input: ProjectIntegrationPrRenderInputDto,
    locale?: SupportedLocale,
  ): {
    readonly title: string;
    readonly body: string;
  };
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
      readonly title: string;
      readonly body: string;
      readonly skipExistingLookup?: boolean;
    },
  ): Promise<CreatedPullRequestDto>;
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
