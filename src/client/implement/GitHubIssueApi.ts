import { inject, injectable } from "inversify";
import {
  GITHUB_MAX_PER_PAGE,
  PROJECT_V2_ISSUE_LABELS_LIMIT,
  SUB_ISSUES_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import type {
  ClientCreatedIssueDto,
  ClientCreateIssueInputDto,
  ClientIssueCommentDto,
  ClientIssueDto,
  ClientIssueEventDto,
  ClientIssueHierarchyDto,
  ClientItemStateDto,
  ClientLinkSubIssueInputDto,
  ClientListIssuesOptionsDto,
} from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import {
  IssueNumber,
  LabelName,
  type RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientIssueApi } from "../interfaces/IClientIssueApi.ts";

const strOf = (l: LabelName | string): string =>
  l instanceof LabelName ? l.getValue() : String(l);

type RawGitHubIssue = {
  number?: number;
  node_id?: string;
  title?: string;
  body?: string | null;
  state?: string;
  pull_request?: unknown;
  parent_issue_url?: string | null;
  sub_issues_summary?: { total?: number };
  author_association?: string | null;
  user?: { login?: string | null; type?: string | null };
  labels?: ReadonlyArray<{ readonly name?: string } | string>;
};

type GqlIssueNode = {
  id?: string;
  number?: number;
  title?: string;
  body?: string | null;
  state?: string;
  labels?: { nodes?: Array<{ name?: string } | null> };
};

const toState = (s?: string): ClientItemStateDto =>
  String(s ?? "open").toLowerCase() === "closed" ? "closed" : "open";

const toClientIssueDto = (
  issue: RawGitHubIssue,
  fallbackNumber?: number,
): ClientIssueDto => ({
  issueNumber: new IssueNumber(issue.number ?? fallbackNumber ?? 1),
  nodeId: issue.node_id ?? "",
  state: toState(issue.state),
  title: issue.title ?? "",
  body: issue.body ?? "",
  labels: (issue.labels ?? [])
    .map((l) => (typeof l === "string" ? l : (l?.name ?? "")))
    .map((s) => s.trim())
    .filter(Boolean),
  isPullRequest: Boolean(issue.pull_request),
  hasParent:
    issue.parent_issue_url === undefined
      ? undefined
      : Boolean(issue.parent_issue_url),
  subIssueCount: issue.sub_issues_summary?.total,
  author_association: issue.author_association,
  user: issue.user,
});

@injectable()
export class GitHubIssueApi implements IClientIssueApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  async getIssue(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueDto> {
    const issue = await this.http.rest<RawGitHubIssue>(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
    );
    return toClientIssueDto(issue, issueNumber.getValue());
  }

  async getHierarchy(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueHierarchyDto> {
    const [o, n] = repository.getValue().split("/"),
      f = `number title body state labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) { nodes { name } }`;
    const gql = await this.http
      .graphql<{
        repository?: {
          issue?: GqlIssueNode & {
            parent?:
              | (GqlIssueNode & {
                  subIssues?: { nodes?: Array<GqlIssueNode | null> };
                })
              | null;
            subIssues?: { nodes?: Array<GqlIssueNode | null> };
          };
        };
      }>(
        `query($o: String!, $n: String!, $num: Int!) { repository(owner: $o, name: $n) { issue(number: $num) { parent { ${f} subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } } }`,
        { o, n, num: issueNumber.getValue() },
        { "GraphQL-Features": "sub_issues" },
      )
      .catch(() => null);
    const mapNode = (x?: GqlIssueNode | null): ClientIssueDto | null =>
      x?.number
        ? {
            issueNumber: new IssueNumber(x.number),
            nodeId: x.id ?? "",
            state: toState(x.state),
            title: x.title ?? "",
            body: x.body ?? "",
            labels: (x.labels?.nodes ?? [])
              .map((l) => (l?.name ?? "").trim())
              .filter(Boolean),
          }
        : null;
    return {
      parent: mapNode(gql?.repository?.issue?.parent),
      subIssues: (gql?.repository?.issue?.subIssues?.nodes ?? [])
        .map(mapNode)
        .filter((x): x is ClientIssueDto => Boolean(x)),
      parentSubIssues: (gql?.repository?.issue?.parent?.subIssues?.nodes ?? [])
        .map(mapNode)
        .filter((x): x is ClientIssueDto => Boolean(x)),
    };
  }

  async listEvents(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueEventDto[]> {
    return this.http.rest<ClientIssueEventDto[]>(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/events?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
  }

  async listComments(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueCommentDto[]> {
    return this.http.rest<ClientIssueCommentDto[]>(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
  }

  async listByLabels(
    repository: RepositorySlug,
    { state = "open", labels = [], limit }: ClientListIssuesOptionsDto = {},
  ): Promise<ClientIssueDto[]> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean),
      parts = [`state=${encodeURIComponent(state)}`];
    if (names.length > 0)
      parts.push(`labels=${encodeURIComponent(names.join(","))}`);
    if (typeof limit === "number") parts.push(`per_page=${limit}`);
    const rows = await this.http.rest<RawGitHubIssue[]>(
      `/repos/${repository.getValue()}/issues?${parts.join("&")}`,
    );
    return (Array.isArray(rows) ? rows : [])
      .filter((i) => !i.pull_request)
      .map((i) => toClientIssueDto(i));
  }

  async createComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/comments`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }

  async updateBody(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ body }) },
    );
  }

  async close(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ state: "closed" }) },
    );
  }

  async create(
    repository: RepositorySlug,
    { title, body = "", labels = [] }: ClientCreateIssueInputDto,
  ): Promise<ClientCreatedIssueDto> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    const created = await this.http.rest<{
      id: number;
      node_id: string;
      number: number;
      html_url: string;
    }>(`/repos/${repository.getValue()}/issues`, {
      method: "POST",
      body: JSON.stringify({ title, body, labels: names }),
    });
    return {
      id: created.id,
      nodeId: created.node_id,
      issueNumber: new IssueNumber(created.number),
      htmlUrl: created.html_url,
    };
  }

  async linkSubIssue(
    repository: RepositorySlug,
    {
      parentIssueNumber,
      parentNodeId,
      childIssueNumber,
      childNodeId,
      childDatabaseId,
    }: ClientLinkSubIssueInputDto,
  ): Promise<void> {
    const slug = repository.getValue(),
      pNode =
        parentNodeId ||
        (
          await this.http.rest<{ node_id: string }>(
            `/repos/${slug}/issues/${parentIssueNumber.getValue()}`,
          )
        ).node_id;
    let cNode = childNodeId,
      cDb = childDatabaseId;
    if (!cNode || typeof cDb !== "number") {
      const c = await this.http.rest<{ id: number; node_id: string }>(
        `/repos/${slug}/issues/${childIssueNumber.getValue()}`,
      );
      cNode = cNode || c.node_id;
      cDb = cDb ?? c.id;
    }
    try {
      await this.http.graphql(
        `mutation($parentId: ID!, $childId: ID!) { addSubIssue(input: { issueId: $parentId, subIssueId: $childId }) { issue { id } } }`,
        { parentId: pNode, childId: cNode },
        { "GraphQL-Features": "sub_issues" },
      );
    } catch {
      await this.http.rest(
        `/repos/${slug}/issues/${parentIssueNumber.getValue()}/sub_issues`,
        { method: "POST", body: JSON.stringify({ sub_issue_id: cDb }) },
      );
    }
  }
}
