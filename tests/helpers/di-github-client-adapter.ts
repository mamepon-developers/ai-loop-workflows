import "reflect-metadata";
import {
  DEFAULT_BASE_BRANCH,
  PROJECT_V2_ISSUE_LABELS_LIMIT,
  SUB_ISSUES_QUERY_LIMIT,
} from "../../core/entities/constants/index.ts";
import type {
  BoardConfigDto,
  IssueContextDto,
} from "../../core/entities/dto/index.ts";
import {
  computeRetryDelayMs,
  GitHubHttpClient,
  GitHubHttpError,
  type IGitHubHttpClient,
  isRetryableStatus,
  isTransientGraphQLError,
} from "../../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  IssueNumber,
  KanbanStatus,
  type KanbanStatusValue,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  type RiskLevelValue,
  RiskSeverity,
  TextVo,
} from "../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../src/DITypes.ts";
import { createContainer } from "../../src/di.config.ts";
import type { IAdvanceParentProjectHandler } from "../../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IBranchLogic } from "../../src/logic/interfaces/IBranchLogic.ts";
import type { IConfigLogic } from "../../src/logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../src/logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../../src/logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { BoardConfig } from "./di-policy-adapters.ts";

export {
  GitHubHttpError as GitHubRestError,
  isRetryableStatus as isRetryableHttpStatus,
  isTransientGraphQLError,
};

export function computeBackoffDelayMs(opts: {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryAfterHeader?: string | null;
  randomImpl?: () => number;
}): number {
  return computeRetryDelayMs(
    opts.attempt,
    opts.baseDelayMs,
    opts.maxDelayMs,
    opts.retryAfterHeader,
    opts.randomImpl,
  );
}

export function isProjectItemAlreadyExistsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : JSON.stringify(err ?? "");
  return /already exists in this project/i.test(msg);
}

export interface GitHubClientOptions {
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  projectIntegration?: {
    branches?: { projectBase?: string; issue?: string; childIssue?: string };
    pullRequest?: { titleTemplate?: string; bodyTemplatePath?: string };
    reviewers?: string[];
  };
}

type GqlNode = {
  id?: string;
  number?: number;
  title?: string;
  body?: string | null;
  state?: string;
  labels?: { nodes?: Array<{ name?: string } | null> };
};

export function createGitHubClient(
  token: string,
  options: GitHubClientOptions = {},
) {
  const container = createContainer({});
  const http = new GitHubHttpClient(token, {
    fetchFn: options.fetchImpl,
    sleepFn: options.sleepImpl,
    randomFn: options.randomImpl,
    maxRetries: options.maxRetries,
    baseDelayMs: options.baseDelayMs,
    maxDelayMs: options.maxDelayMs,
  });
  container
    .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
    .toConstantValue(http);

  const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);
  const branchLogic = container.get<IBranchLogic>(DI_TYPES.BranchLogic);
  const kanbanLogic = container.get<IKanbanLogic>(DI_TYPES.KanbanLogic);
  const riskLogic = container.get<IRiskLogic>(DI_TYPES.RiskLogic);
  const kanbanPresenter = container.get<IKanbanPresenter>(
    DI_TYPES.KanbanPresenter,
  );
  const issuePresenter = container.get<IIssuePresenter>(
    DI_TYPES.IssuePresenter,
  );
  const prPresenter = container.get<IPullRequestPresenter>(
    DI_TYPES.PullRequestPresenter,
  );
  const advanceParentHandler = container.get<IAdvanceParentProjectHandler>(
    DI_TYPES.AdvanceParentProjectHandler,
  );

  async function getDefaultBranch(repo: string): Promise<string> {
    const r = await http.rest<{ default_branch?: string }>(`/repos/${repo}`);
    if (!r?.default_branch)
      throw new Error(`Could not resolve default branch for ${repo}`);
    return r.default_branch;
  }

  async function branchExists(repo: string, branch: string): Promise<boolean> {
    const encoded = branch.split("/").map(encodeURIComponent).join("/");
    try {
      const r = await http.rest<{ object?: { sha?: string } }>(
        `/repos/${repo}/git/ref/heads/${encoded}`,
      );
      return Boolean(r?.object?.sha);
    } catch (err) {
      if (err instanceof GitHubHttpError && err.status === 404) return false;
      throw err;
    }
  }

  async function findOpenPullRequest(
    repo: string,
    { head, base }: { head: string; base: string },
  ): Promise<number | null> {
    const owner = repo.split("/")[0];
    const q = new URLSearchParams({
      state: "open",
      head: `${owner}:${head}`,
      base,
    });
    const prs = await http.rest<Array<{ number?: number }>>(
      `/repos/${repo}/pulls?${q.toString()}`,
    );
    return Array.isArray(prs) && typeof prs[0]?.number === "number"
      ? prs[0].number
      : null;
  }

  async function createPullRequest(
    repo: string,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<{ number: number; html_url: string }> {
    const pr = await http.rest<{ number: number; html_url: string }>(
      `/repos/${repo}/pulls`,
      { method: "POST", body: JSON.stringify(input) },
    );
    return { number: pr.number, html_url: pr.html_url };
  }

  function toIssueDto(
    repoSlug: RepositorySlug,
    node: {
      number: number;
      title?: string;
      body?: string | null;
      state?: string;
      labels: string[];
    },
  ): IssueContextDto {
    const labels = node.labels.map((l) => new LabelName(l)),
      risk = riskLogic.extractRiskFromLabels(labels);
    return {
      repository: repoSlug,
      issueNumber: new IssueNumber(node.number),
      state:
        String(node.state ?? "open").toLowerCase() === "closed"
          ? "closed"
          : "open",
      title: new TextVo(node.title ?? ""),
      body: new BodyVo(node.body ?? ""),
      labels,
      status: kanbanLogic.resolveLatestStatus(labels),
      impact: risk.impact,
      severity: risk.severity,
    };
  }

  const resolveBoardDto = (board: BoardConfig): BoardConfigDto =>
    board.owner instanceof TextVo
      ? (board as BoardConfigDto)
      : configLogic.normalizeConfig({
          board: board as unknown as Record<string, unknown>,
        }).board;

  const toRawBoard = (board: BoardConfig): Record<string, unknown> =>
    board.owner instanceof TextVo
      ? {
          owner: board.owner.getValue(),
          projectNumber:
            (board as BoardConfigDto).projectNumber?.getValue() ?? null,
          fields: (board as BoardConfigDto).fields.toPlain(),
          statuses: (board as BoardConfigDto).statuses.toPlain(),
        }
      : (board as unknown as Record<string, unknown>);

  async function completeParentProjectIfAllSubIssuesReleased(
    repo: string,
    childIssueNumber: number,
    board: BoardConfig,
  ): Promise<boolean> {
    const repoSlug = new RepositorySlug(repo),
      [owner, name] = repo.split("/");
    const f = `id databaseId number title state labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) { nodes { name } }`;
    const gql = await http
      .graphql<{
        repository?: {
          issue?: GqlNode & {
            parent?:
              | (GqlNode & { subIssues?: { nodes?: Array<GqlNode | null> } })
              | null;
          };
        };
      }>(
        `query($owner: String!, $name: String!, $issueNumber: Int!) { repository(owner: $owner, name: $name) { issue(number: $issueNumber) { ${f} parent { ${f} subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } } }`,
        { owner, name, issueNumber: childIssueNumber },
        { "GraphQL-Features": "sub_issues" },
      )
      .catch(() => null);
    const pNode = gql?.repository?.issue?.parent;
    if (!pNode?.number) return false;

    const config = configLogic.normalizeConfig({
      board: toRawBoard(board),
      branches: options.projectIntegration?.branches,
      pullRequest: options.projectIntegration?.pullRequest
        ? { projectIntegration: options.projectIntegration.pullRequest }
        : undefined,
      reviewers: options.projectIntegration?.reviewers,
    });
    const subIssues = (pNode.subIssues?.nodes ?? [])
      .filter((n): n is GqlNode & { number: number } => Boolean(n?.number))
      .map((n) =>
        toIssueDto(repoSlug, {
          number: n.number,
          title: n.title,
          state: n.state,
          labels: (n.labels?.nodes ?? [])
            .map((l) => l?.name ?? "")
            .filter(Boolean),
        }),
      );
    const parentLabels = (pNode.labels?.nodes ?? [])
      .map((l) => l?.name ?? "")
      .filter(Boolean);
    const intBranch = branchLogic.expandPattern(
      config.branches.projectBase.getValue(),
      new IssueNumber(pNode.number),
    );
    const hasIntBranch = await branchExists(repo, intBranch.getValue()).catch(
      () => false,
    );
    if (!hasIntBranch) {
      await advanceParentHandler.handle({
        repository: repoSlug,
        config,
        defaultBranch: new BranchName(DEFAULT_BASE_BRANCH),
        hierarchy: {
          parent: toIssueDto(repoSlug, {
            number: pNode.number,
            title: pNode.title,
            body: "",
            state: pNode.state,
            labels: parentLabels,
          }),
          subIssues,
          integrationBranch: null,
        },
      });
      return false;
    }

    const defaultBranchStr = await getDefaultBranch(repo).catch(
      () => DEFAULT_BASE_BRANCH,
    );
    const existingPrNum = await findOpenPullRequest(repo, {
      head: intBranch.getValue(),
      base: defaultBranchStr,
    });
    const parentFull = await http
      .rest<{ title?: string; body?: string | null }>(
        `/repos/${repo}/issues/${pNode.number}`,
      )
      .catch(() => ({ title: pNode.title, body: "" }));
    const parentDto = toIssueDto(repoSlug, {
      number: pNode.number,
      title: parentFull.title ?? pNode.title,
      body: parentFull.body ?? "",
      state: pNode.state,
      labels: parentLabels,
    });

    await advanceParentHandler.handle({
      repository: repoSlug,
      config,
      defaultBranch: new BranchName(defaultBranchStr),
      hierarchy: { parent: parentDto, subIssues, integrationBranch: intBranch },
      existingIntegrationPrNumber: existingPrNum
        ? new PullRequestNumber(existingPrNum)
        : null,
    });
    return false;
  }

  return {
    rest: <T = unknown>(path: string, init?: RequestInit) =>
      http.rest<T>(path, init),
    graphql: <T = Record<string, unknown>>(
      query: string,
      vars?: Record<string, unknown>,
      headers?: Record<string, string>,
    ) => http.graphql<T>(query, vars, headers),
    ensureLabel: (repo: string, label: string) =>
      kanbanPresenter.ensureLabel(new RepositorySlug(repo), label),
    getIssue: (repo: string, num: number) =>
      http.rest<{
        id?: number;
        number: number;
        node_id?: string;
        title?: string;
        body?: string | null;
        state?: string;
      }>(`/repos/${repo}/issues/${num}`),
    getDefaultBranch,
    branchExists,
    createBranchFromBase: (
      repo: string,
      inp: { branch: string; baseBranch: string },
    ) =>
      prPresenter.createRemoteBranchFromBase(
        new RepositorySlug(repo),
        new BranchName(inp.branch),
        new BranchName(inp.baseBranch),
      ),
    findOpenPullRequest,
    createPullRequest,
    addSubIssue: (
      repo: string,
      inp: {
        parentIssueNumber: number;
        parentNodeId?: string;
        childIssueNumber: number;
        childNodeId?: string;
        childDatabaseId?: number;
      },
    ) =>
      issuePresenter.linkSubIssue(new RepositorySlug(repo), {
        parentIssueNumber: new IssueNumber(inp.parentIssueNumber),
        parentNodeId: inp.parentNodeId,
        childIssueNumber: new IssueNumber(inp.childIssueNumber),
        childNodeId: inp.childNodeId,
        childDatabaseId: inp.childDatabaseId,
      }),
    replyToPullRequestReviewComment: (
      repo: string,
      prNumber: number,
      commentId: number,
      body: string,
    ) =>
      prPresenter.replyToReviewComment(
        new RepositorySlug(repo),
        new PullRequestNumber(prNumber),
        commentId,
        body,
      ),
    completeParentProjectIfAllSubIssuesReleased,
    syncIssueKanban: async (params: {
      repo: string;
      issueNumber: number;
      board: BoardConfig;
      statusKey?: KanbanStatusValue | "";
      impact?: RiskLevelValue | "";
      severity?: RiskLevelValue | "";
    }) => {
      const boardDto = resolveBoardDto(params.board);
      const res = await kanbanPresenter.syncIssueKanban({
        repository: new RepositorySlug(params.repo),
        issueNumber: new IssueNumber(params.issueNumber),
        board: boardDto,
        status: params.statusKey ? new KanbanStatus(params.statusKey) : null,
        impact: params.impact ? new RiskImpact(params.impact) : null,
        severity: params.severity ? new RiskSeverity(params.severity) : null,
      });
      if (params.statusKey === "release")
        await completeParentProjectIfAllSubIssuesReleased(
          params.repo,
          params.issueNumber,
          boardDto,
        );
      return res;
    },
  };
}
