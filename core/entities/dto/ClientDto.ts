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

export interface ClientPullRequestFileDto {
  readonly filename: string;
  readonly additions: number;
  readonly deletions: number;
}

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
  readonly state?: ClientItemStateDto;
  readonly title?: string;
  readonly body?: string;
  readonly labels: readonly string[];
  readonly isPullRequest?: boolean;
  readonly hasParent?: boolean;
  readonly subIssueCount?: number;
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
}

export interface ClientIssueEventDto {
  readonly id: number;
  readonly event: string;
  readonly created_at?: string;
  readonly label?: { readonly name: string };
}

export interface ClientIssueCommentDto {
  readonly body?: string | null;
  readonly created_at?: string;
  /** GitHub の `author_association`（OWNER / MEMBER / COLLABORATOR / CONTRIBUTOR / NONE 等）。 */
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
}

export interface ClientListIssuesOptionsDto {
  readonly state?: "open" | "closed" | "all";
  readonly labels?: readonly (LabelName | string)[];
  readonly limit?: number;
}

export interface ClientIssueHierarchyDto {
  readonly parent: ClientIssueDto | null;
  readonly subIssues: readonly ClientIssueDto[];
  readonly parentSubIssues: readonly ClientIssueDto[];
}

export interface ClientPullRequestDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly state: ClientItemStateDto;
  readonly title: string;
  readonly body: string;
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly labels: readonly string[];
  readonly mergeable: boolean | null;
  readonly mergeableState: string | null;
}

export interface ClientPullRequestReviewDto {
  readonly id: number;
  readonly state?: string | null;
  readonly body?: string | null;
  readonly submitted_at?: string | null;
  readonly html_url?: string | null;
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
}

export interface ClientReviewCommentDto {
  readonly id: number;
  readonly pull_request_review_id?: number | null;
  readonly in_reply_to_id?: number | null;
  readonly path: string;
  readonly line?: number | null;
  readonly original_line?: number | null;
  readonly diff_hunk?: string | null;
  readonly body: string;
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
}

export interface ClientEventIssueDto {
  readonly number: number;
  readonly node_id?: string;
  readonly id?: number;
  readonly title?: string;
  readonly body?: string | null;
  readonly state?: string;
  readonly pull_request?: unknown;
  readonly parent_issue_url?: string | null;
  readonly sub_issues_summary?: { readonly total?: number };
  readonly author_association?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
  readonly labels?: ReadonlyArray<{ readonly name?: string } | string>;
}

export interface ClientEventPullRequestDto {
  readonly number: number;
  readonly state?: string;
  readonly title?: string;
  readonly body?: string | null;
  readonly mergeable?: boolean | null;
  readonly mergeable_state?: string | null;
  readonly head: { readonly ref: string };
  readonly base: { readonly ref: string };
  readonly labels?: ReadonlyArray<{ readonly name?: string } | string>;
}

export interface ClientEventPayloadDto {
  readonly action?: string;
  readonly label?: { readonly name?: string };
  /** イベントを発生させたユーザー（`labeled` ではラベル付与者）。 */
  readonly sender?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
  readonly issue?: ClientEventIssueDto;
  readonly pull_request?: ClientEventPullRequestDto;
  readonly repository?: { readonly default_branch?: string };
  readonly head_commit?: { readonly message?: string };
  /** `pull_request_review` イベント時のレビュー情報。 */
  readonly review?: {
    readonly id?: number;
    readonly state?: string | null;
    readonly author_association?: string | null;
    readonly user?: {
      readonly login?: string | null;
      readonly type?: string | null;
    };
  };
}
