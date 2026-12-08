import type {
  BranchName,
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../vo/index.ts";

/** Tracker-agnostic open/closed state of an issue or pull request. */
export type ClientItemStateDto = "open" | "closed";

/** Input payload for creating a new issue via `IClientIssueApi.create`. */
export interface ClientCreateIssueInputDto {
  readonly title: string;
  readonly body?: string;
  readonly labels?: readonly (LabelName | string)[];
}

/** Newly created issue metadata returned by `IClientIssueApi.create`. */
export interface ClientCreatedIssueDto {
  readonly id: number;
  readonly nodeId: string;
  readonly issueNumber: IssueNumber;
  readonly htmlUrl: string;
}

/** Input payload for linking a child sub-issue to a parent issue via `IClientIssueApi.linkSubIssue`. */
export interface ClientLinkSubIssueInputDto {
  readonly parentIssueNumber: IssueNumber;
  readonly parentNodeId?: string;
  readonly childIssueNumber: IssueNumber;
  readonly childNodeId?: string;
  readonly childDatabaseId?: number;
}

/** Result of creating a remote branch from a base branch via `IClientPullRequestApi.createBranchFromBase`. */
export type ClientBranchCreateResultDto = "created" | "exists";

export interface ClientPullRequestRefDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly htmlUrl: string;
}

export interface ClientCreatePullRequestInputDto {
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly title: string;
  readonly body: string;
}

export interface ClientUpdatePullRequestInputDto {
  readonly title: string;
  readonly body: string;
}

export type ClientCreatePullRequestResultDto =
  | { readonly kind: "created"; readonly pullRequest: ClientPullRequestRefDto }
  | { readonly kind: "conflict"; readonly error?: unknown };

export interface ClientBoardFieldOptionDto {
  readonly id: string;
  readonly name: string;
}

export interface ClientBoardFieldDto {
  readonly id: string;
  readonly name: string;
  readonly options: readonly ClientBoardFieldOptionDto[];
}

export interface ClientBoardDto {
  readonly id: string;
  readonly number: number;
  readonly fields: readonly ClientBoardFieldDto[];
}

export interface ClientResolveBoardInputDto {
  readonly repository: RepositorySlug;
  readonly owner?: string;
  readonly projectNumber?: number | null;
}

export interface ClientUpdateSingleSelectFieldInputDto {
  readonly boardId: string;
  readonly itemId: string;
  readonly fieldId: string;
  readonly optionId: string;
}

export type ClientAddBoardItemResultDto =
  | { readonly kind: "added"; readonly itemId: string }
  | { readonly kind: "conflict"; readonly error?: unknown };

export interface ClientIssueDto {
  readonly issueNumber: IssueNumber;
  readonly nodeId: string;
  readonly labels: readonly string[];
}
