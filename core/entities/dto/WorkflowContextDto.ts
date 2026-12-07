import type {
  BranchName,
  IssueNumber,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
} from "../vo/index.ts";

export type GitHubItemStateDto = "open" | "closed";

/** Issue being processed by a workflow stage. */
export interface IssueContextDto {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly state: GitHubItemStateDto;
  readonly title: string;
  readonly body: string;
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
  readonly title: string;
  readonly body: string;
  readonly labels: readonly LabelName[];
}

/** Label ⇔ board status/risk synchronisation request (`null` = leave unchanged / cleared). */
export interface KanbanSyncDto {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly fromStatus: KanbanStatus | null;
  readonly toStatus: KanbanStatus | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
}

/** Board item state captured during reconciliation. */
export interface BoardIssueSnapshotDto {
  readonly issueNumber: IssueNumber;
  readonly boardStatus: KanbanStatus | null;
  readonly labelStatus: KanbanStatus | null;
  readonly labels: readonly LabelName[];
  readonly state: GitHubItemStateDto;
}

/** Parent Project Issue and its sub-issues. */
export interface ParentProjectHierarchyDto {
  readonly parent: IssueContextDto;
  readonly subIssues: readonly IssueContextDto[];
  readonly integrationBranch: BranchName | null;
}
