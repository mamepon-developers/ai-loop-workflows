import type {
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  ClientActorVo,
  CountVo,
  FlagVo,
  IssueNumber,
  IssueStateFilterVo,
  ItemStateVo,
  LabelColorVo,
  LabelName,
  LabelTargetVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
  TitleVo,
} from "../vo/index.ts";

/** Tracker-agnostic open/closed state of an issue or pull request. */
export type ClientItemStateDto = ItemStateVo;

/** Label definition metadata passed to `IClientLabelApi.ensureLabel`. */
export interface ClientLabelDefinitionDto {
  readonly color: LabelColorVo;
  readonly description?: TextVo;
  readonly target?: LabelTargetVo;
}

/** Input payload for creating a new issue via `IClientIssueApi.create`. */
export interface ClientCreateIssueInputDto {
  readonly title: TitleVo;
  readonly body?: BodyVo;
  readonly labels?: readonly LabelName[];
}

/** Newly created issue metadata returned by `IClientIssueApi.create`. */
export interface ClientCreatedIssueDto {
  readonly id: CountVo;
  readonly nodeId: TextVo;
  readonly issueNumber: IssueNumber;
  readonly htmlUrl: TextVo;
}

/** Input payload for linking a child sub-issue to a parent issue via `IClientIssueApi.linkSubIssue`. */
export interface ClientLinkSubIssueInputDto {
  readonly parentIssueNumber: IssueNumber;
  readonly parentNodeId?: TextVo;
  readonly childIssueNumber: IssueNumber;
  readonly childNodeId?: TextVo;
  readonly childDatabaseId?: CountVo;
}

/** Result of creating a remote branch from a base branch via `IClientPullRequestApi.createBranchFromBase`. */
export type ClientBranchCreateResultDto = BranchCreateResultVo;

export interface ClientPullRequestFileDto {
  readonly filename: TextVo;
  readonly additions: CountVo;
  readonly deletions: CountVo;
}

export interface ClientPullRequestRefDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly htmlUrl: TextVo;
}

export interface ClientCreatePullRequestInputDto {
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly title: TitleVo;
  readonly body: BodyVo;
}

export interface ClientUpdatePullRequestInputDto {
  readonly title: TitleVo;
  readonly body: BodyVo;
}

export interface ClientCreatePullRequestResultDto {
  readonly created: FlagVo;
  readonly pullRequest: ClientPullRequestRefDto | null;
  readonly conflictReason: TextVo | null;
}

export interface ClientBoardFieldOptionDto {
  readonly id: TextVo;
  readonly name: TitleVo;
}

export interface ClientBoardFieldDto {
  readonly id: TextVo;
  readonly name: TitleVo;
  readonly options: readonly ClientBoardFieldOptionDto[];
}

export interface ClientBoardDto {
  readonly id: TextVo;
  readonly number: CountVo;
  readonly fields: readonly ClientBoardFieldDto[];
}

export interface ClientResolveBoardInputDto {
  readonly repository: RepositorySlug;
  readonly owner?: TextVo;
  readonly projectNumber?: CountVo | null;
}

export interface ClientUpdateSingleSelectFieldInputDto {
  readonly boardId: TextVo;
  readonly itemId: TextVo;
  readonly fieldId: TextVo;
  readonly optionId: TextVo;
}

export interface ClientAddBoardItemResultDto {
  readonly added: FlagVo;
  readonly itemId: TextVo | null;
  readonly conflictReason: TextVo | null;
}

export interface ClientIssueDto {
  readonly issueNumber: IssueNumber;
  readonly nodeId: TextVo;
  readonly state?: ClientItemStateDto;
  readonly title?: TextVo;
  readonly body?: BodyVo;
  readonly labels: readonly LabelName[];
  readonly isPullRequest?: FlagVo;
  readonly hasParent?: FlagVo;
  readonly subIssueCount?: CountVo;
  readonly authorAssociation?: TextVo | null;
  readonly user?: ClientActorVo | null;
}

export interface ClientIssueEventDto {
  readonly id: CountVo;
  readonly event: TextVo;
  readonly createdAt?: TextVo;
  readonly label?: LabelName | null;
}

export interface ClientIssueCommentDto {
  readonly body?: BodyVo | null;
  readonly createdAt?: TextVo;
  /** トラッカーの作成者関連（GitHub の `author_association`: OWNER / MEMBER / COLLABORATOR 等）。 */
  readonly authorAssociation?: TextVo | null;
  readonly user?: ClientActorVo | null;
}

export interface ClientListIssuesOptionsDto {
  readonly state?: IssueStateFilterVo;
  readonly labels?: readonly LabelName[];
  readonly limit?: CountVo;
}

export interface ClientIssueHierarchyDto {
  readonly parent: ClientIssueDto | null;
  readonly subIssues: readonly ClientIssueDto[];
  readonly parentSubIssues: readonly ClientIssueDto[];
}

export interface ClientPullRequestDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly state: ClientItemStateDto;
  readonly title: TextVo;
  readonly body: BodyVo;
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly labels: readonly LabelName[];
  readonly mergeable: FlagVo | null;
  readonly mergeableState: TextVo | null;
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
