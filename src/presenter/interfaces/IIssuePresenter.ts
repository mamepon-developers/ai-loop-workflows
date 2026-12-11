import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  GuardrailEvaluationDto,
  ReviewGateVerdictDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type { TemplateVariables } from "../../../core/entities/utility/index.ts";
import type {
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
export type ChecklistItemDto = {
  readonly index: number;
  readonly text: string;
  readonly details: string;
};
export type CreatedIssueDto = {
  readonly id: number;
  readonly nodeId: string;
  readonly issueNumber: IssueNumber;
  readonly htmlUrl: string;
};
export interface IIssuePresenter {
  renderSpecBody(
    variables: TemplateVariables,
    locale?: SupportedLocale,
  ): string;
  renderReviewGateComment(
    input: {
      readonly pullRequestNumber: PullRequestNumber;
      readonly guardrail: GuardrailEvaluationDto;
      readonly verdict: ReviewGateVerdictDto;
      readonly aiReason: string;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): string;
  upsertPullRequestSection(issueBody: string, prUrl: string): string;
  upsertChildPullRequestLink(
    parentBody: string,
    childIssueNumber: number,
    prUrl: string,
  ): string;
  linkChildPullRequestToParent(
    repository: RepositorySlug,
    parentIssueNumber: IssueNumber,
    childIssueNumber: IssueNumber,
    prUrl: string,
  ): Promise<void>;
  extractUncheckedChecklist(markdown: string): readonly ChecklistItemDto[];
  applyVerifiedChecklist(
    markdown: string,
    verifiedIndices: readonly number[],
  ): string;
  formatProjectIntegrationPrLine(
    pr?: { readonly number: number; readonly htmlUrl?: string | null } | null,
    locale?: SupportedLocale,
  ): string;
  upsertProjectIntegrationPrLine(
    body: string,
    pr?: { readonly number: number; readonly htmlUrl?: string | null } | null,
    locale?: SupportedLocale,
  ): string;
  postComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  postWaitComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    reason: string,
    locale?: SupportedLocale,
    category?: WaitReasonCategory,
    aiLabel?: LabelName | string,
  ): Promise<void>;
  removeAiLabel?(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    aiLabel?: LabelName | string,
  ): Promise<void>;
  createIssue(
    repository: RepositorySlug,
    input: {
      readonly title: string;
      readonly body?: string;
      readonly labels?: readonly (LabelName | string)[];
    },
  ): Promise<CreatedIssueDto>;
  updateIssueBody(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  closeIssue(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<void>;
  addLabels(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  linkSubIssue(
    repository: RepositorySlug,
    input: {
      readonly parentIssueNumber: IssueNumber;
      readonly parentNodeId?: string;
      readonly childIssueNumber: IssueNumber;
      readonly childNodeId?: string;
      readonly childDatabaseId?: number;
    },
  ): Promise<void>;
}
