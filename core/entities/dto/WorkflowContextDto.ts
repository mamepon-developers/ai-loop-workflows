import type {
  BodyVo,
  BranchName,
  IssueNumber,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../vo/index.ts";
import type { ClientItemStateDto } from "./ClientDto.ts";

/** @deprecated Use `ClientItemStateDto` instead. */
export type GitHubItemStateDto = ClientItemStateDto;

/** Issue being processed by a workflow stage. */
export interface IssueContextDto {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly state: ClientItemStateDto;
  readonly title: TextVo;
  readonly body: BodyVo;
  readonly labels: readonly LabelName[];
  readonly status: KanbanStatus | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
}

/** Pull Request being evaluated / revised. */
export interface PullRequestContextDto {
  readonly repository: RepositorySlug;
  readonly pullRequestNumber: PullRequestNumber;
  readonly linkedIssueNumber: IssueNumber | null;
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly title: TextVo;
  readonly body: BodyVo;
  readonly labels: readonly LabelName[];
}

/** Label -> board status/risk synchronisation request (`null` = leave unchanged / cleared). */
export interface KanbanSyncDto {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly fromStatus: KanbanStatus | null;
  readonly toStatus: KanbanStatus | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
}

/** Parent Project Issue and its sub-issues. */
export interface ParentProjectHierarchyDto {
  readonly parent: IssueContextDto;
  readonly subIssues: readonly IssueContextDto[];
  readonly integrationBranch: BranchName | null;
}
