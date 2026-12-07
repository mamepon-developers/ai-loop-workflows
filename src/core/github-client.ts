import { appendFileSync } from "node:fs";
import type {
  BoardConfig,
  BoardIssueSnapshot,
  BranchNamingConfig,
  GitHubComment,
  GitHubIssue,
  GitHubIssueEvent,
  GitHubLabel,
  GitHubPullRequestReview,
  GitHubPullRequestReviewComment,
  KanbanStatusKey,
  KanbanSyncParams,
  KanbanSyncResult,
  PullRequestTemplateConfig,
  RelatedIssueSummary,
} from "../types/domain.ts";
import {
  buildProjectBaseBranchName,
  evaluateParentProjectCompletion,
  evaluateProjectIntegrationAction,
} from "../policies/risk-policy.ts";
import {
  buildProjectIntegrationPrVariables,
  ensureLinkedIssueReference,
  formatProjectIntegrationPrLine,
  isProjectIntegrationPrLinePending,
  renderPullRequestTitle,
  upsertProjectIntegrationPrLine,
} from "../policies/pull-request-policy.ts";
import { renderMarkdownTemplateWithOverride } from "./template-engine.ts";
import {
  BOT_LOGIN_SUFFIX,
  DEFAULT_BASE_BRANCH,
  DEFAULT_BOT_FALLBACK_NAME,
  DEFAULT_FALLBACK_LABEL_COLOR,
  DEFAULT_GITHUB_MAX_RETRIES,
  DEFAULT_GITHUB_RETRY_BASE_DELAY_MS,
  DEFAULT_GITHUB_RETRY_MAX_DELAY_MS,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  GITHUB_ACCEPT_HEADER,
  GITHUB_API_BASE_URL,
  GITHUB_API_VERSION,
  GITHUB_GRAPHQL_URL,
  GITHUB_MAX_PER_PAGE,
  GITHUB_NOREPLY_EMAIL_DOMAIN,
  GITHUB_USER_AGENT,
  HTTP_STATUS_FORBIDDEN,
  HTTP_STATUS_NO_CONTENT,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_UNPROCESSABLE_ENTITY,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
  LABEL_PREFIX_AUTO_RELEASE,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  MAX_BOARD_ITEMS_PAGES,
  MAX_GRAPHQL_ERROR_PREVIEW_CHARS,
  MS_PER_SECOND,
  PR_STATE_OPEN,
  PROJECT_V2_FIELDS_QUERY_LIMIT,
  PROJECT_V2_ISSUE_LABELS_LIMIT,
  PROJECT_V2_ITEM_FIELD_VALUES_LIMIT,
  REPO_PROJECTS_V2_QUERY_LIMIT,
  RETRYABLE_HTTP_STATUS_CODES,
  SUB_ISSUES_QUERY_LIMIT,
} from "./constants.ts";

interface ProjectV2FieldOption {
  id: string;
  name: string;
}

interface ProjectV2FieldNode {
  id?: string;
  name?: string;
  options?: ProjectV2FieldOption[];
}

interface ProjectV2Node {
  id: string;
  number?: number;
  title: string;
  closed?: boolean;
  fields: {
    nodes: ProjectV2FieldNode[];
  };
}

export function extractLabelNames(labels: GitHubLabel[] = []): string[] {
  return labels.map((l) => (typeof l === "string" ? l : l.name));
}

export function setActionOutput(
  key: string,
  value: string | number | boolean,
): void {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}

export interface GitHubClient {
  rest: <T = unknown>(path: string, options?: RequestInit) => Promise<T>;
  graphql: <T = Record<string, unknown>>(
    query: string,
    variables?: Record<string, unknown>,
  ) => Promise<T>;
  ensureLabel: (repo: string, labelName: string) => Promise<void>;
  getIssue: (repo: string, issueNumber: number) => Promise<GitHubIssue>;
  listIssueComments: (
    repo: string,
    issueNumber: number,
  ) => Promise<GitHubComment[]>;
  listIssueEvents: (
    repo: string,
    issueNumber: number,
  ) => Promise<GitHubIssueEvent[]>;
  updateIssue: (
    repo: string,
    issueNumber: number,
    payload: Record<string, unknown>,
  ) => Promise<GitHubIssue>;
  createIssue: (
    repo: string,
    params: { title: string; body?: string; labels?: string[] },
  ) => Promise<GitHubIssue>;
  commentIssue: (
    repo: string,
    issueOrPrNumber: number,
    body: string,
  ) => Promise<GitHubComment>;
  addLabels: (
    repo: string,
    issueOrPrNumber: number,
    labels: string[],
  ) => Promise<void>;
  setGateLabelOnPr: (
    repo: string,
    prNumber: number,
    eligible: boolean,
  ) => Promise<void>;
  clearGateLabelsOnPr: (repo: string, prNumber: number) => Promise<void>;
  listPullRequestReviews: (
    repo: string,
    prNumber: number,
  ) => Promise<GitHubPullRequestReview[]>;
  listPullRequestReviewComments: (
    repo: string,
    prNumber: number,
  ) => Promise<GitHubPullRequestReviewComment[]>;
  replyToPullRequestReviewComment: (
    repo: string,
    prNumber: number,
    commentId: number,
    body: string,
  ) => Promise<GitHubPullRequestReviewComment>;
  requestPullRequestReviewers: (
    repo: string,
    prNumber: number,
    reviewers: string[],
  ) => Promise<void>;
  resolveCommitIdentity: (
    appSlug?: string,
  ) => Promise<{ name: string; email: string }>;
  listBoardIssueSnapshots: (
    repo: string,
    board: BoardConfig,
  ) => Promise<BoardIssueSnapshot[]>;
  applyExclusiveStatusLabel: (
    repo: string,
    issueNumber: number,
    currentLabels: string[],
    targetStatusKey: KanbanStatusKey,
  ) => Promise<boolean>;
  getIssueHierarchy: (
    repo: string,
    issueNumber: number,
  ) => Promise<{
    hasParent: boolean;
    parent: RelatedIssueSummary | null;
    subIssues: RelatedIssueSummary[];
    parentSubIssues: RelatedIssueSummary[];
  }>;
  addSubIssue: (
    repo: string,
    params: {
      parentIssueNumber: number;
      parentNodeId?: string;
      childIssueNumber: number;
      childNodeId?: string;
      childDatabaseId?: number;
    },
  ) => Promise<void>;
  completeParentProjectIfAllSubIssuesReleased: (
    repo: string,
    childIssueNumber: number,
    board: BoardConfig,
    projectNumberOverride?: string | number,
  ) => Promise<boolean>;
  syncIssueKanban: (params: KanbanSyncParams) => Promise<KanbanSyncResult>;
  getDefaultBranch: (repo: string) => Promise<string>;
  /** `branch` は `refs/heads/` 接頭辞なしのブランチ名（例: `ai/project-64`）を渡すこと。 */
  branchExists: (repo: string, branch: string) => Promise<boolean>;
  /**
   * `branch` / `baseBranch` は `refs/heads/` 接頭辞なしのブランチ名を渡すこと
   * （接頭辞付きで渡すと `refs/heads/refs/heads/...` になる）。
   */
  createBranchFromBase: (
    repo: string,
    params: { branch: string; baseBranch: string },
  ) => Promise<{ created: boolean }>;
  /**
   * `head` は `owner:` 修飾なしのブランチ名を渡すこと（内部で `<repo owner>:<head>` に組み立てる）。
   */
  findOpenPullRequest: (
    repo: string,
    params: { head: string; base: string },
  ) => Promise<number | null>;
  /**
   * 既に同一 head/base の open PR がある場合や、head と base の間に差分コミットがない場合
   * （`No commits between ...`）は GitHub が HTTP 422 を返し `GitHubRestError` が投げられる。
   * 呼び出し側は `findOpenPullRequest` との併用時も含めて 422 のハンドリングを考慮すること。
   */
  createPullRequest: (
    repo: string,
    params: { head: string; base: string; title: string; body: string },
  ) => Promise<{ number: number; html_url: string }>;
}

/** REST 呼び出しが非 2xx で失敗したときに投げられるエラー（HTTP ステータスを保持する）。 */
export class GitHubRestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "GitHubRestError";
    this.status = status;
  }
}

function hasHttpStatus(
  err: unknown,
  status: number,
): err is GitHubRestError {
  return err instanceof GitHubRestError && err.status === status;
}

/** git ref のパス用にブランチ名をエンコードする（`/` 区切りは保持する）。 */
function encodeRefPath(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

export function formatGitHubNoreplyIdentity(actor: {
  id?: number;
  login: string;
}): { name: string; email: string } {
  const name = actor.login.trim();
  const email =
    typeof actor.id === "number" && actor.id > 0
      ? `${actor.id}+${name}@${GITHUB_NOREPLY_EMAIL_DOMAIN}`
      : `${name}@${GITHUB_NOREPLY_EMAIL_DOMAIN}`;
  return { name, email };
}

export interface GitHubClientOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
  /**
   * Settings for Project integration PRs (branch naming, PR title/body template, reviewers).
   * Optional so that existing `syncIssueKanban` callers keep working; when omitted the
   * integration branch is `ai/project-<N>` and built-in templates are used.
   */
  projectIntegration?: ProjectIntegrationOptions;
}

export interface ProjectIntegrationOptions {
  branches?: Partial<BranchNamingConfig>;
  pullRequest?: Partial<PullRequestTemplateConfig>;
  reviewers?: string[];
  /** Caller repository root used to resolve `pullRequest.bodyTemplatePath` (default: `process.cwd()`). */
  repoRoot?: string;
}

const PROJECT_INTEGRATION_PR_BODY_TEMPLATE = "github/pull-request/project-body.md";

const RETRYABLE_HTTP_STATUSES = new Set<number>(RETRYABLE_HTTP_STATUS_CODES);

const TRANSIENT_GRAPHQL_MESSAGE_RE =
  /something went wrong while executing your query|service unavailable|bad gateway|gateway timeout|timed? out|internal server error|temporarily unavailable|secondary rate limit|abuse detection/i;

const TRANSIENT_GRAPHQL_TYPES = new Set([
  "INTERNAL",
  "SERVICE_UNAVAILABLE",
  "RATE_LIMITED",
]);

const PROJECT_ITEM_ALREADY_EXISTS_RE =
  /content already exists in this project/i;

export function isProjectItemAlreadyExistsError(err: unknown): boolean {
  if (!err) return false;
  if (Array.isArray(err)) {
    return err.some((entry) => {
      if (!entry || typeof entry !== "object") return false;
      const msg = (entry as { message?: unknown }).message;
      return (
        typeof msg === "string" && PROJECT_ITEM_ALREADY_EXISTS_RE.test(msg)
      );
    });
  }
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : JSON.stringify(err);
  return PROJECT_ITEM_ALREADY_EXISTS_RE.test(message);
}

export function isRetryableHttpStatus(status: number, bodyText = ""): boolean {
  if (RETRYABLE_HTTP_STATUSES.has(status)) {
    return true;
  }
  if (
    status === HTTP_STATUS_FORBIDDEN &&
    /secondary rate limit/i.test(bodyText)
  ) {
    return true;
  }
  return false;
}

export function isTransientGraphQLError(errors: unknown): boolean {
  if (!Array.isArray(errors) || errors.length === 0) {
    return false;
  }
  return errors.every((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const errObj = entry as { message?: unknown; type?: unknown };
    const msg = typeof errObj.message === "string" ? errObj.message : "";
    const errType =
      typeof errObj.type === "string" ? errObj.type.toUpperCase() : "";
    return (
      TRANSIENT_GRAPHQL_TYPES.has(errType) ||
      TRANSIENT_GRAPHQL_MESSAGE_RE.test(msg)
    );
  });
}

export function computeBackoffDelayMs(params: {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryAfterHeader?: string | null;
  randomImpl?: () => number;
}): number {
  const {
    attempt,
    baseDelayMs,
    maxDelayMs,
    retryAfterHeader,
    randomImpl = Math.random,
  } = params;

  if (retryAfterHeader) {
    const retryAfterSec = Number(retryAfterHeader.trim());
    if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
      return Math.min(retryAfterSec * MS_PER_SECOND, maxDelayMs);
    }
  }

  const exponential = baseDelayMs * 2 ** attempt;
  const jitter = Math.floor(randomImpl() * Math.max(1, Math.floor(baseDelayMs / 2)));
  return Math.min(exponential + jitter, maxDelayMs);
}

export function createGitHubClient(
  token?: string,
  clientOptions: GitHubClientOptions = {},
): GitHubClient {
  if (!token) {
    throw new Error(
      "GitHub token is required. Configure GH_APP_ID + GH_APP_PRIVATE_KEY (recommended) or PROJECT_PAT.",
    );
  }

  const maxRetries = clientOptions.maxRetries ?? DEFAULT_GITHUB_MAX_RETRIES;
  const baseDelayMs =
    clientOptions.baseDelayMs ?? DEFAULT_GITHUB_RETRY_BASE_DELAY_MS;
  const maxDelayMs =
    clientOptions.maxDelayMs ?? DEFAULT_GITHUB_RETRY_MAX_DELAY_MS;
  const fetchFn = clientOptions.fetchImpl ?? fetch;
  const sleepFn =
    clientOptions.sleepImpl ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const randomFn = clientOptions.randomImpl ?? Math.random;
  const projectIntegrationOptions: ProjectIntegrationOptions =
    clientOptions.projectIntegration ?? {};

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: GITHUB_ACCEPT_HEADER,
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": GITHUB_USER_AGENT,
  };

  async function requestWithRetry(
    url: string,
    init: RequestInit,
    label: string,
  ): Promise<{ res: Response; bodyText: string }> {
    let lastNetworkErr: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetchFn(url, init);
        const bodyText =
          res.status === HTTP_STATUS_NO_CONTENT ? "" : await res.text();

        if (
          !res.ok &&
          attempt < maxRetries &&
          isRetryableHttpStatus(res.status, bodyText)
        ) {
          const delayMs = computeBackoffDelayMs({
            attempt,
            baseDelayMs,
            maxDelayMs,
            retryAfterHeader: res.headers.get("retry-after"),
            randomImpl: randomFn,
          });
          console.warn(
            `[github-client] Transient HTTP ${res.status} on ${label} (attempt ${attempt + 1}/${maxRetries + 1}); retrying in ${delayMs}ms...`,
          );
          await sleepFn(delayMs);
          continue;
        }

        return { res, bodyText };
      } catch (networkErr) {
        lastNetworkErr = networkErr;
        if (attempt >= maxRetries) {
          throw networkErr;
        }
        const delayMs = computeBackoffDelayMs({
          attempt,
          baseDelayMs,
          maxDelayMs,
          randomImpl: randomFn,
        });
        console.warn(
          `[github-client] Network error on ${label} (attempt ${attempt + 1}/${maxRetries + 1}): ${networkErr instanceof Error ? networkErr.message : String(networkErr)}; retrying in ${delayMs}ms...`,
        );
        await sleepFn(delayMs);
      }
    }

    throw lastNetworkErr ?? new Error(`GitHub request failed: ${label}`);
  }

  async function rest<T = unknown>(
    path: string,
    options: RequestInit = {},
  ): Promise<T> {
    const method = options.method ?? "GET";
    const { res, bodyText } = await requestWithRetry(
      `${GITHUB_API_BASE_URL}${path}`,
      {
        ...options,
        headers: {
          ...headers,
          ...((options.headers as Record<string, string> | undefined) ?? {}),
        },
      },
      `REST ${method} ${path}`,
    );
    if (!res.ok) {
      throw new GitHubRestError(
        `GitHub REST ${method} ${path} failed (${res.status}): ${bodyText}`,
        res.status,
      );
    }
    if (res.status === HTTP_STATUS_NO_CONTENT || !bodyText) return null as T;
    return JSON.parse(bodyText) as T;
  }

  async function graphql<T = Record<string, unknown>>(
    query: string,
    variables: Record<string, unknown> = {},
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const { res, bodyText } = await requestWithRetry(
        GITHUB_GRAPHQL_URL,
        {
          method: "POST",
          headers: {
            ...headers,
            ...extraHeaders,
          },
          body: JSON.stringify({ query, variables }),
        },
        "GraphQL POST /graphql",
      );

      let json: { data?: T; errors?: unknown } | null = null;
      try {
        json = bodyText
          ? (JSON.parse(bodyText) as { data?: T; errors?: unknown })
          : null;
      } catch {
        throw new Error(
          `GitHub GraphQL error (${res.status}): ${bodyText.slice(0, MAX_GRAPHQL_ERROR_PREVIEW_CHARS)}`,
        );
      }

      if (res.ok && json && !json.errors && json.data) {
        return json.data;
      }

      if (attempt < maxRetries && isTransientGraphQLError(json?.errors)) {
        const delayMs = computeBackoffDelayMs({
          attempt,
          baseDelayMs,
          maxDelayMs,
          randomImpl: randomFn,
        });
        console.warn(
          `[github-client] Transient GraphQL error (attempt ${attempt + 1}/${maxRetries + 1}); retrying in ${delayMs}ms...`,
        );
        await sleepFn(delayMs);
        continue;
      }

      throw new Error(
        `GitHub GraphQL error: ${JSON.stringify(json?.errors ?? json ?? bodyText)}`,
      );
    }

    throw new Error("GitHub GraphQL request exhausted retries.");
  }

  async function ensureLabel(repo: string, labelName: string): Promise<void> {
    try {
      await rest(`/repos/${repo}/labels/${encodeURIComponent(labelName)}`);
    } catch {
      const color = LABEL_COLORS[labelName] ?? DEFAULT_FALLBACK_LABEL_COLOR;
      const description = LABEL_DESCRIPTIONS[labelName];
      await rest(`/repos/${repo}/labels`, {
        method: "POST",
        body: JSON.stringify({
          name: labelName,
          color,
          ...(description ? { description } : {}),
        }),
      }).catch(() => {});
    }
  }

  async function getIssue(
    repo: string,
    issueNumber: number,
  ): Promise<GitHubIssue> {
    return rest<GitHubIssue>(`/repos/${repo}/issues/${issueNumber}`);
  }

  async function listIssueComments(
    repo: string,
    issueNumber: number,
  ): Promise<GitHubComment[]> {
    const firstPath = `/repos/${repo}/issues/${issueNumber}/comments?per_page=${GITHUB_MAX_PER_PAGE}`;
    const { res, bodyText } = await requestWithRetry(
      `${GITHUB_API_BASE_URL}${firstPath}`,
      { headers },
      `REST GET ${firstPath}`,
    );
    if (!res.ok) {
      return [];
    }
    const linkHeader = res.headers.get("link") ?? "";
    const lastMatch = linkHeader.match(/<([^>]+)>;\s*rel="last"/);
    if (lastMatch?.[1]) {
      const lastPage = await requestWithRetry(
        lastMatch[1],
        { headers },
        `REST GET ${firstPath} (last page)`,
      );
      if (lastPage.res.ok && lastPage.bodyText) {
        return JSON.parse(lastPage.bodyText) as GitHubComment[];
      }
    }
    return bodyText ? (JSON.parse(bodyText) as GitHubComment[]) : [];
  }

  async function listIssueEvents(
    repo: string,
    issueNumber: number,
  ): Promise<GitHubIssueEvent[]> {
    const firstPath = `/repos/${repo}/issues/${issueNumber}/events?per_page=${GITHUB_MAX_PER_PAGE}`;
    const { res, bodyText } = await requestWithRetry(
      `${GITHUB_API_BASE_URL}${firstPath}`,
      { headers },
      `REST GET ${firstPath}`,
    );
    if (!res.ok) {
      return [];
    }
    const linkHeader = res.headers.get("link") ?? "";
    const lastMatch = linkHeader.match(/<([^>]+)>;\s*rel="last"/);
    if (lastMatch?.[1]) {
      const lastPage = await requestWithRetry(
        lastMatch[1],
        { headers },
        `REST GET ${firstPath} (last page)`,
      );
      if (lastPage.res.ok && lastPage.bodyText) {
        return JSON.parse(lastPage.bodyText) as GitHubIssueEvent[];
      }
    }
    return bodyText ? (JSON.parse(bodyText) as GitHubIssueEvent[]) : [];
  }

  async function updateIssue(
    repo: string,
    issueNumber: number,
    payload: Record<string, unknown>,
  ): Promise<GitHubIssue> {
    return rest<GitHubIssue>(`/repos/${repo}/issues/${issueNumber}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  async function createIssue(
    repo: string,
    {
      title,
      body = "",
      labels = [],
    }: { title: string; body?: string; labels?: string[] },
  ): Promise<GitHubIssue> {
    for (const l of labels) {
      await ensureLabel(repo, l);
    }
    return rest<GitHubIssue>(`/repos/${repo}/issues`, {
      method: "POST",
      body: JSON.stringify({ title, body, labels }),
    });
  }

  async function commentIssue(
    repo: string,
    issueOrPrNumber: number,
    body: string,
  ): Promise<GitHubComment> {
    return rest<GitHubComment>(
      `/repos/${repo}/issues/${issueOrPrNumber}/comments`,
      {
        method: "POST",
        body: JSON.stringify({ body }),
      },
    );
  }

  async function addLabels(
    repo: string,
    issueOrPrNumber: number,
    labels: string[],
  ): Promise<void> {
    for (const label of labels) {
      await ensureLabel(repo, label);
    }
    if (labels.length === 0) return;
    await rest(`/repos/${repo}/issues/${issueOrPrNumber}/labels`, {
      method: "POST",
      body: JSON.stringify({ labels }),
    });
  }

  async function setGateLabelOnPr(
    repo: string,
    prNumber: number,
    eligible: boolean,
  ): Promise<void> {
    await ensureLabel(repo, LABEL_AUTO_RELEASE_ELIGIBLE);
    await ensureLabel(repo, LABEL_AUTO_RELEASE_BLOCKED);
    const pr = await getIssue(repo, prNumber);
    const current = extractLabelNames(pr.labels);
    const filtered = current.filter(
      (l) => !l.startsWith(LABEL_PREFIX_AUTO_RELEASE),
    );
    filtered.push(
      eligible ? LABEL_AUTO_RELEASE_ELIGIBLE : LABEL_AUTO_RELEASE_BLOCKED,
    );
    await rest(`/repos/${repo}/issues/${prNumber}/labels`, {
      method: "PUT",
      body: JSON.stringify({ labels: filtered }),
    });
  }

  async function resolveCallerBoard(
    repo: string,
    board: BoardConfig,
    overrideNumber?: number | null,
  ): Promise<ProjectV2Node | null> {
    const [repoOwner, repoName] = repo.split("/");
    const targetNumber = overrideNumber ?? board.projectNumber ?? null;
    const fragment = `
      id
      number
      title
      closed
      fields(first: ${PROJECT_V2_FIELDS_QUERY_LIMIT}) {
        nodes {
          ... on ProjectV2SingleSelectField {
            id
            name
            options { id name }
          }
        }
      }
    `;

    // Resolve Project v2 linked to the caller repository itself
    try {
      const repoRes = await graphql<{
        repository?: { projectsV2?: { nodes?: Array<ProjectV2Node | null> } };
      }>(
        `query($repoOwner: String!, $repoName: String!) {
          repository(owner: $repoOwner, name: $repoName) {
            projectsV2(first: ${REPO_PROJECTS_V2_QUERY_LIMIT}) {
              nodes { ${fragment} }
            }
          }
        }`,
        { repoOwner, repoName },
      );
      const repoProjects = (
        repoRes?.repository?.projectsV2?.nodes ?? []
      ).filter((p): p is ProjectV2Node => Boolean(p && !p.closed));

      if (targetNumber) {
        const matched = repoProjects.find((p) => p.number === targetNumber);
        if (matched) return matched;
      } else if (repoProjects.length > 0) {
        return repoProjects[0];
      }
    } catch {
      // Fallback if board is specified by number on owner
    }

    if (!targetNumber) {
      return null;
    }

    const owner = board.owner || repoOwner;
    try {
      const userRes = await graphql<{ user?: { projectV2?: ProjectV2Node } }>(
        `query($owner: String!, $number: Int!) {
          user(login: $owner) { projectV2(number: $number) { ${fragment} } }
        }`,
        { owner, number: targetNumber },
      );
      if (userRes?.user?.projectV2) return userRes.user.projectV2;
    } catch {
      // Fallback to organization
    }
    const orgRes = await graphql<{
      organization?: { projectV2?: ProjectV2Node };
    }>(
      `query($owner: String!, $number: Int!) {
        organization(login: $owner) { projectV2(number: $number) { ${fragment} } }
      }`,
      { owner, number: targetNumber },
    );
    return orgRes?.organization?.projectV2 ?? null;
  }

  function normalizeKey(str: string): string {
    return str.toLowerCase().replace(/[\s_-]+/g, "");
  }

  async function applyExclusivePrefixedLabel(
    repo: string,
    issueNumber: number,
    currentLabels: string[],
    prefix: "status:" | "impact:" | "severity:",
    targetLabel: string,
  ): Promise<void> {
    await ensureLabel(repo, targetLabel);
    const targetLower = targetLabel.toLowerCase();
    const hasTarget = currentLabels.some(
      (l) => l.toLowerCase() === targetLower,
    );

    if (!hasTarget) {
      await rest(`/repos/${repo}/issues/${issueNumber}/labels`, {
        method: "POST",
        body: JSON.stringify({ labels: [targetLabel] }),
      });
    }

    const staleLabels = currentLabels.filter(
      (l) =>
        l.toLowerCase().startsWith(prefix) && l.toLowerCase() !== targetLower,
    );
    for (const stale of staleLabels) {
      await rest(
        `/repos/${repo}/issues/${issueNumber}/labels/${encodeURIComponent(stale)}`,
        { method: "DELETE" },
      ).catch(() => {});
    }
  }

  interface GraphQLIssueHierarchyNode {
    id?: string;
    databaseId?: number;
    number?: number;
    title?: string;
    state?: string;
    labels?: { nodes?: Array<{ name?: string } | null> };
  }

  function toRelatedIssueSummary(
    node?: GraphQLIssueHierarchyNode | null,
  ): RelatedIssueSummary | null {
    if (!node?.number) return null;
    return {
      id: node.databaseId,
      number: node.number,
      nodeId: node.id,
      title: node.title ?? "",
      state: node.state ?? "OPEN",
      labels: (node.labels?.nodes ?? [])
        .map((l) => l?.name ?? "")
        .filter(Boolean),
    };
  }

  async function getIssueHierarchy(
    repo: string,
    issueNumber: number,
  ): Promise<{
    hasParent: boolean;
    parent: RelatedIssueSummary | null;
    subIssues: RelatedIssueSummary[];
    parentSubIssues: RelatedIssueSummary[];
  }> {
    const [repoOwner, repoName] = repo.split("/");
    try {
      const data = await graphql<{
        repository?: {
          issue?: GraphQLIssueHierarchyNode & {
            parent?:
              | (GraphQLIssueHierarchyNode & {
                  subIssues?: {
                    nodes?: Array<GraphQLIssueHierarchyNode | null>;
                  };
                })
              | null;
            subIssues?: {
              nodes?: Array<GraphQLIssueHierarchyNode | null>;
            };
          };
        };
      }>(
        `query($owner: String!, $name: String!, $issueNumber: Int!) {
          repository(owner: $owner, name: $name) {
            issue(number: $issueNumber) {
              id
              databaseId
              number
              title
              state
              parent {
                id
                databaseId
                number
                title
                state
                labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) {
                  nodes { name }
                }
                subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) {
                  nodes {
                    id
                    databaseId
                    number
                    title
                    state
                    labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) {
                      nodes { name }
                    }
                  }
                }
              }
              subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) {
                nodes {
                  id
                  databaseId
                  number
                  title
                  state
                  labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) {
                    nodes { name }
                  }
                }
              }
            }
          }
        }`,
        { owner: repoOwner, name: repoName, issueNumber },
        { "GraphQL-Features": "sub_issues" },
      );

      const issueNode = data?.repository?.issue;
      const parent = toRelatedIssueSummary(issueNode?.parent);
      const subIssues = (issueNode?.subIssues?.nodes ?? [])
        .map((n) => toRelatedIssueSummary(n))
        .filter((n): n is RelatedIssueSummary => Boolean(n));
      const parentSubIssues = (issueNode?.parent?.subIssues?.nodes ?? [])
        .map((n) => toRelatedIssueSummary(n))
        .filter((n): n is RelatedIssueSummary => Boolean(n));

      return {
        hasParent: Boolean(parent),
        parent,
        subIssues,
        parentSubIssues,
      };
    } catch {
      // Fallback to REST sub-issues endpoints
      let parent: RelatedIssueSummary | null = null;
      try {
        const restParent = await rest<GitHubIssue>(
          `/repos/${repo}/issues/${issueNumber}/parent`,
        );
        if (restParent?.number) {
          parent = {
            id: restParent.id,
            number: restParent.number,
            nodeId: restParent.node_id,
            title: restParent.title,
            state: restParent.state,
            labels: extractLabelNames(restParent.labels),
          };
        }
      } catch {
        // 404 when the issue has no parent
      }

      let subIssues: RelatedIssueSummary[] = [];
      try {
        const restSubs = await rest<GitHubIssue[]>(
          `/repos/${repo}/issues/${issueNumber}/sub_issues?per_page=${SUB_ISSUES_QUERY_LIMIT}`,
        );
        if (Array.isArray(restSubs)) {
          subIssues = restSubs.map((s) => ({
            id: s.id,
            number: s.number,
            nodeId: s.node_id,
            title: s.title,
            state: s.state,
            labels: extractLabelNames(s.labels),
          }));
        }
      } catch {
        // Ignore if unsupported
      }

      let parentSubIssues: RelatedIssueSummary[] = [];
      if (parent) {
        try {
          const restParentSubs = await rest<GitHubIssue[]>(
            `/repos/${repo}/issues/${parent.number}/sub_issues?per_page=${SUB_ISSUES_QUERY_LIMIT}`,
          );
          if (Array.isArray(restParentSubs)) {
            parentSubIssues = restParentSubs.map((s) => ({
              id: s.id,
              number: s.number,
              nodeId: s.node_id,
              title: s.title,
              state: s.state,
              labels: extractLabelNames(s.labels),
            }));
          }
        } catch {
          // Ignore if unsupported
        }
      }

      return {
        hasParent: Boolean(parent),
        parent,
        subIssues,
        parentSubIssues,
      };
    }
  }

  async function addSubIssue(
    repo: string,
    {
      parentIssueNumber,
      parentNodeId,
      childIssueNumber,
      childNodeId,
      childDatabaseId,
    }: {
      parentIssueNumber: number;
      parentNodeId?: string;
      childIssueNumber: number;
      childNodeId?: string;
      childDatabaseId?: number;
    },
  ): Promise<void> {
    let resolvedParentNodeId = parentNodeId;
    let resolvedChildNodeId = childNodeId;
    let resolvedChildDbId = childDatabaseId;

    if (!resolvedParentNodeId) {
      const p = await getIssue(repo, parentIssueNumber);
      resolvedParentNodeId = p.node_id;
    }
    if (!resolvedChildNodeId || !resolvedChildDbId) {
      const c = await getIssue(repo, childIssueNumber);
      resolvedChildNodeId = resolvedChildNodeId || c.node_id;
      resolvedChildDbId = resolvedChildDbId ?? c.id;
    }

    try {
      await graphql(
        `mutation($parentId: ID!, $childId: ID!) {
          addSubIssue(input: { issueId: $parentId, subIssueId: $childId }) {
            issue { id }
            subIssue { id }
          }
        }`,
        { parentId: resolvedParentNodeId, childId: resolvedChildNodeId },
        { "GraphQL-Features": "sub_issues" },
      );
      return;
    } catch {
      if (typeof resolvedChildDbId === "number") {
        await rest(`/repos/${repo}/issues/${parentIssueNumber}/sub_issues`, {
          method: "POST",
          body: JSON.stringify({ sub_issue_id: resolvedChildDbId }),
        });
        return;
      }
      throw new Error(
        `Failed to link child Issue #${childIssueNumber} as a sub-issue of #${parentIssueNumber}.`,
      );
    }
  }

  /**
   * Strict existence check for the Project integration branch: the response must echo
   * the exact ref. Any failure (exception, 404, unexpected payload) is treated as
   * "no integration branch"; the caller then skips without completing the parent.
   */
  async function projectIntegrationBranchExists(
    repo: string,
    branch: string,
  ): Promise<boolean> {
    try {
      const ref = await rest<{ ref?: string }>(
        `/repos/${repo}/git/ref/heads/${encodeRefPath(branch)}`,
      );
      return ref?.ref === `refs/heads/${branch}`;
    } catch {
      return false;
    }
  }

  async function completeParentProjectIfAllSubIssuesReleased(
    repo: string,
    childIssueNumber: number,
    board: BoardConfig,
    projectNumberOverride?: string | number,
  ): Promise<boolean> {
    try {
      const hierarchy = await getIssueHierarchy(repo, childIssueNumber);
      if (!hierarchy.hasParent || !hierarchy.parent) {
        return false;
      }

      const decision = evaluateParentProjectCompletion({
        parentState: hierarchy.parent.state,
        parentLabels: hierarchy.parent.labels,
        statuses: board.statuses,
        subIssues: hierarchy.parentSubIssues,
      });

      if (!decision.shouldComplete) {
        console.log(
          `[github-client] Parent #${hierarchy.parent.number}: ${decision.reason}`,
        );
        return false;
      }

      console.log(
        `[github-client] Parent #${hierarchy.parent.number}: ${decision.reason}`,
      );

      const parentNumber = hierarchy.parent.number;
      const projectBranch = buildProjectBaseBranchName(
        parentNumber,
        projectIntegrationOptions.branches?.projectBase,
      );
      const projectBranchFound = await projectIntegrationBranchExists(
        repo,
        projectBranch,
      );
      let existingIntegrationPrNumber: number | null = null;
      let defaultBranch = "";
      if (projectBranchFound) {
        try {
          defaultBranch = await getDefaultBranch(repo);
        } catch (defaultBranchErr) {
          defaultBranch = DEFAULT_BASE_BRANCH;
          console.warn(
            `[github-client] Failed to resolve default branch; falling back to "${DEFAULT_BASE_BRANCH}":`,
            defaultBranchErr,
          );
        }
        existingIntegrationPrNumber = await findOpenPullRequest(repo, {
          head: projectBranch,
          base: defaultBranch,
        });
      }
      const integration = evaluateProjectIntegrationAction({
        projectBranchExists: projectBranchFound,
        existingIntegrationPrNumber,
      });
      console.log(
        `[github-client] Parent #${parentNumber}: ${integration.reason}`,
      );

      if (integration.action === "already_open") {
        // Self-heal: a previous run may have opened the PR but failed (or raced) before
        // replacing the "未作成" placeholder. Only the PR number is known here.
        if (existingIntegrationPrNumber !== null) {
          await recordIntegrationPrInParentBody(
            repo,
            parentNumber,
            { number: existingIntegrationPrNumber },
            { onlyIfPending: true },
          );
        }
        return false;
      }
      if (integration.action === "open_integration_pr") {
        let parentTitle = hierarchy.parent.title;
        let parentBody: string | null = null;
        try {
          const parentIssue = await getIssue(repo, parentNumber);
          parentTitle = parentIssue.title || parentTitle;
          parentBody = parentIssue.body ?? null;
        } catch (parentErr) {
          console.warn(
            `[github-client] Failed to fetch parent Project #${parentNumber} body; continuing without overview:`,
            parentErr,
          );
        }
        const prTemplate = projectIntegrationOptions.pullRequest;
        const prVariables = buildProjectIntegrationPrVariables({
          parentNumber,
          parentTitle,
          parentBody,
          subIssues: hierarchy.parentSubIssues,
          headBranch: projectBranch,
          baseBranch: defaultBranch,
        });
        const prTitle = renderPullRequestTitle(
          prTemplate?.titleTemplate,
          {
            ISSUE_NUMBER: parentNumber,
            ISSUE_TITLE: prVariables.ISSUE_TITLE,
            HEAD_BRANCH: projectBranch,
            BASE_BRANCH: defaultBranch,
          },
          DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
        );
        const prBody = ensureLinkedIssueReference(
          renderMarkdownTemplateWithOverride(
            PROJECT_INTEGRATION_PR_BODY_TEMPLATE,
            prTemplate?.bodyTemplatePath,
            prVariables,
            { repoRoot: projectIntegrationOptions.repoRoot },
          ),
          parentNumber,
          "Closes",
        );
        let pr: { number: number; html_url?: string };
        try {
          pr = await createPullRequest(repo, {
            head: projectBranch,
            base: defaultBranch,
            title: prTitle,
            body: prBody,
          });
        } catch (createErr) {
          // Concurrent runs (e.g. promote-release and kanban-sync) may both pass the
          // open-PR lookup; the loser gets 422. Re-check and skip quietly if the PR now exists.
          const racedPrNumber = await findOpenPullRequest(repo, {
            head: projectBranch,
            base: defaultBranch,
          }).catch(() => null);
          if (racedPrNumber !== null) {
            console.log(
              `[github-client] Parent #${parentNumber}: integration PR #${racedPrNumber} was opened concurrently; skipping.`,
            );
            await recordIntegrationPrInParentBody(
              repo,
              parentNumber,
              { number: racedPrNumber },
              { onlyIfPending: true },
            );
            return false;
          }
          throw createErr;
        }
        const reviewers = projectIntegrationOptions.reviewers ?? [];
        if (reviewers.length > 0) {
          try {
            await requestPullRequestReviewers(repo, pr.number, reviewers);
          } catch (reviewerErr) {
            console.warn(
              `[github-client] Failed to request reviewers for integration PR #${pr.number}:`,
              reviewerErr,
            );
          }
        }
        await recordIntegrationPrInParentBody(repo, parentNumber, pr);
        await commentIssue(
          repo,
          parentNumber,
          `🔀 **統合 PR を作成しました**: 全子 Issue が \`Release\` に到達したため、統合 PR ${pr.html_url || `#${pr.number}`}（\`${projectBranch}\` → \`${defaultBranch}\`）を作成しました。人間のレビュー・マージ後に本 Project Issue は自動でクローズされ \`Done\` へ移動します。`,
        ).catch(() => {});
        return false;
      }

      // skip_no_integration_branch: Done is reached only via integration PR merge
      // or a manual close of the parent Issue, never directly from here.
      return false;
    } catch (err) {
      console.warn(
        `[github-client] Failed to check parent Project completion for child #${childIssueNumber}:`,
        err,
      );
      return false;
    }
  }

  /**
   * Records the integration PR in the parent Project body by replacing the marker-tagged
   * "統合 PR" line (appending it when absent). Re-fetches the latest body to avoid overwriting
   * concurrent edits, skips the PATCH when nothing changes, and never throws.
   * With `onlyIfPending`, the body is touched only while the line is missing or still "未作成".
   */
  async function recordIntegrationPrInParentBody(
    repo: string,
    parentNumber: number,
    pr: { number: number; html_url?: string | null },
    options: { onlyIfPending?: boolean } = {},
  ): Promise<void> {
    try {
      const latestParent = await getIssue(repo, parentNumber);
      const currentBody = latestParent.body ?? "";
      if (options.onlyIfPending && !isProjectIntegrationPrLinePending(currentBody)) {
        return;
      }
      const nextBody = upsertProjectIntegrationPrLine(
        currentBody,
        formatProjectIntegrationPrLine(pr),
      );
      if (nextBody !== currentBody) {
        await updateIssue(repo, parentNumber, { body: nextBody });
      }
    } catch (bodyErr) {
      console.warn(
        `[github-client] Failed to record integration PR #${pr.number} in parent Project #${parentNumber} body:`,
        bodyErr,
      );
    }
  }

  interface ExistingProjectV2Item {
    id: string;
    isArchived: boolean;
  }

  async function addProjectV2Item(
    projectId: string,
    contentId: string,
  ): Promise<string> {
    const addData = await graphql<{
      addProjectV2ItemById: { item: { id: string } };
    }>(
      `mutation($projectId: ID!, $contentId: ID!) {
        addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
          item { id }
        }
      }`,
      { projectId, contentId },
    );
    return addData.addProjectV2ItemById.item.id;
  }

  async function findExistingProjectV2Item(
    projectId: string,
    contentId: string,
  ): Promise<ExistingProjectV2Item | null> {
    interface ProjectItemNode {
      id?: string;
      isArchived?: boolean;
      project?: { id?: string } | null;
    }
    interface ProjectItemsConn {
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      nodes?: Array<ProjectItemNode | null>;
    }

    let cursor: string | null = null;
    for (let page = 0; page < MAX_BOARD_ITEMS_PAGES; page++) {
      const data: {
        node?: {
          projectItems?: ProjectItemsConn;
        } | null;
      } = await graphql(
        `query($contentId: ID!, $cursor: String) {
          node(id: $contentId) {
            ... on Issue {
              projectItems(first: ${GITHUB_MAX_PER_PAGE}, after: $cursor, includeArchived: true) {
                pageInfo {
                  hasNextPage
                  endCursor
                }
                nodes {
                  id
                  isArchived
                  project { id }
                }
              }
            }
            ... on PullRequest {
              projectItems(first: ${GITHUB_MAX_PER_PAGE}, after: $cursor, includeArchived: true) {
                pageInfo {
                  hasNextPage
                  endCursor
                }
                nodes {
                  id
                  isArchived
                  project { id }
                }
              }
            }
          }
        }`,
        { contentId, cursor },
      );

      const conn = data?.node?.projectItems;
      const matched = (conn?.nodes ?? []).find(
        (n) => Boolean(n?.id) && n?.project?.id === projectId,
      );
      if (matched?.id) {
        return {
          id: matched.id,
          isArchived: Boolean(matched.isArchived),
        };
      }

      if (!conn?.pageInfo?.hasNextPage || !conn.pageInfo.endCursor) {
        break;
      }
      cursor = conn.pageInfo.endCursor;
    }

    return null;
  }

  async function unarchiveProjectV2ItemIfNeeded(
    projectId: string,
    item: ExistingProjectV2Item,
  ): Promise<void> {
    if (!item.isArchived) return;
    await graphql(
      `mutation($projectId: ID!, $itemId: ID!) {
        unarchiveProjectV2Item(input: { projectId: $projectId, itemId: $itemId }) {
          item { id }
        }
      }`,
      { projectId, itemId: item.id },
    ).catch((err) => {
      console.warn(
        `[github-client] Failed to unarchive ProjectV2 item ${item.id}:`,
        err,
      );
    });
  }

  async function ensureProjectV2ItemId(
    projectId: string,
    contentId: string,
  ): Promise<string> {
    try {
      return await addProjectV2Item(projectId, contentId);
    } catch (err) {
      if (!isProjectItemAlreadyExistsError(err)) {
        throw err;
      }

      console.warn(
        `[github-client] Content ${contentId} already exists in project ${projectId}; resolving existing ProjectV2Item ID...`,
      );

      const lookupAttempts = maxRetries + 1;
      for (let attempt = 0; attempt < lookupAttempts; attempt++) {
        const existing = await findExistingProjectV2Item(projectId, contentId);
        if (existing) {
          await unarchiveProjectV2ItemIfNeeded(projectId, existing);
          return existing.id;
        }

        if (attempt < lookupAttempts - 1) {
          const delayMs = computeBackoffDelayMs({
            attempt,
            baseDelayMs,
            maxDelayMs,
            randomImpl: randomFn,
          });
          await sleepFn(delayMs);

          try {
            return await addProjectV2Item(projectId, contentId);
          } catch (retryErr) {
            if (!isProjectItemAlreadyExistsError(retryErr)) {
              throw retryErr;
            }
          }
        }
      }

      throw err;
    }
  }

  async function syncIssueKanban({
    repo,
    issueNumber,
    board,
    projectNumberOverride,
    statusKey = "",
    impact = "",
    severity = "",
  }: KanbanSyncParams): Promise<KanbanSyncResult> {
    const issue = await getIssue(repo, issueNumber);
    const currentLabels = extractLabelNames(issue.labels);

    if (statusKey) {
      await applyExclusivePrefixedLabel(
        repo,
        issueNumber,
        currentLabels,
        LABEL_PREFIX_STATUS,
        `${LABEL_PREFIX_STATUS}${statusKey.toLowerCase()}`,
      );
    }
    if (impact) {
      await applyExclusivePrefixedLabel(
        repo,
        issueNumber,
        currentLabels,
        LABEL_PREFIX_IMPACT,
        `${LABEL_PREFIX_IMPACT}${impact.toLowerCase()}`,
      );
    }
    if (severity) {
      await applyExclusivePrefixedLabel(
        repo,
        issueNumber,
        currentLabels,
        LABEL_PREFIX_SEVERITY,
        `${LABEL_PREFIX_SEVERITY}${severity.toLowerCase()}`,
      );
    }

    const overrideNum = projectNumberOverride
      ? Number(projectNumberOverride)
      : null;
    const project = await resolveCallerBoard(repo, board, overrideNum);
    if (!project) {
      console.warn(
        `[github-client] No board configured or linked on caller repository "${repo}". Skipping board sync.`,
      );
      if (statusKey === "release") {
        await completeParentProjectIfAllSubIssuesReleased(
          repo,
          issueNumber,
          board,
          projectNumberOverride,
        );
      }
      return { issue, projectItemId: null };
    }

    const itemId = await ensureProjectV2ItemId(project.id, issue.node_id);

    const statusOptionName = statusKey ? board.statuses[statusKey] : "";
    const updates: Array<[string, string]> = [
      [board.fields.status, statusOptionName],
      [board.fields.impact, impact],
      [board.fields.severity, severity],
    ];

    for (const [fieldName, optionValue] of updates) {
      if (!optionValue) continue;
      const field = project.fields.nodes.find(
        (f) => f?.name && normalizeKey(f.name) === normalizeKey(fieldName),
      );
      const option = field?.options?.find(
        (o) => normalizeKey(o.name) === normalizeKey(optionValue),
      );
      if (!field?.id || !option?.id) continue;
      await graphql(
        `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
          updateProjectV2ItemFieldValue(input: {
            projectId: $projectId
            itemId: $itemId
            fieldId: $fieldId
            value: { singleSelectOptionId: $optionId }
          }) { projectV2Item { id } }
        }`,
        {
          projectId: project.id,
          itemId,
          fieldId: field.id,
          optionId: option.id,
        },
      );
    }

    if (statusKey === "release") {
      await completeParentProjectIfAllSubIssuesReleased(
        repo,
        issueNumber,
        board,
        projectNumberOverride,
      );
    }

    return { issue, projectItemId: itemId };
  }

  async function resolveCommitIdentity(
    appSlug?: string,
  ): Promise<{ name: string; email: string }> {
    const cleanSlug = appSlug?.trim();
    if (cleanSlug) {
      const botLogin = cleanSlug.endsWith(BOT_LOGIN_SUFFIX)
        ? cleanSlug
        : `${cleanSlug}${BOT_LOGIN_SUFFIX}`;
      try {
        const botUser = await rest<{ id?: number; login?: string }>(
          `/users/${encodeURIComponent(botLogin)}`,
        );
        return formatGitHubNoreplyIdentity({
          id: botUser?.id,
          login: botUser?.login || botLogin,
        });
      } catch {
        return formatGitHubNoreplyIdentity({ login: botLogin });
      }
    }

    try {
      const currentUser = await rest<{ id?: number; login?: string }>("/user");
      if (currentUser?.login) {
        return formatGitHubNoreplyIdentity({
          id: currentUser.id,
          login: currentUser.login,
        });
      }
    } catch {
      // GitHub App installation tokens without appSlug fall through to default bot identity
    }

    return {
      name: DEFAULT_BOT_FALLBACK_NAME,
      email: `${DEFAULT_BOT_FALLBACK_NAME}@${GITHUB_NOREPLY_EMAIL_DOMAIN}`,
    };
  }

  async function clearGateLabelsOnPr(
    repo: string,
    prNumber: number,
  ): Promise<void> {
    const pr = await getIssue(repo, prNumber);
    const current = extractLabelNames(pr.labels);
    const gateLabels = current.filter((l) =>
      l.toLowerCase().startsWith(LABEL_PREFIX_AUTO_RELEASE),
    );
    for (const stale of gateLabels) {
      await rest(
        `/repos/${repo}/issues/${prNumber}/labels/${encodeURIComponent(stale)}`,
        { method: "DELETE" },
      ).catch(() => {});
    }
  }

  async function listPullRequestReviews(
    repo: string,
    prNumber: number,
  ): Promise<GitHubPullRequestReview[]> {
    return rest<GitHubPullRequestReview[]>(
      `/repos/${repo}/pulls/${prNumber}/reviews?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
  }

  async function listPullRequestReviewComments(
    repo: string,
    prNumber: number,
  ): Promise<GitHubPullRequestReviewComment[]> {
    return rest<GitHubPullRequestReviewComment[]>(
      `/repos/${repo}/pulls/${prNumber}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
  }

  async function replyToPullRequestReviewComment(
    repo: string,
    prNumber: number,
    commentId: number,
    body: string,
  ): Promise<GitHubPullRequestReviewComment> {
    return rest<GitHubPullRequestReviewComment>(
      `/repos/${repo}/pulls/${prNumber}/comments/${commentId}/replies`,
      {
        method: "POST",
        body: JSON.stringify({ body }),
      },
    );
  }

  async function requestPullRequestReviewers(
    repo: string,
    prNumber: number,
    reviewers: string[],
  ): Promise<void> {
    const unique = [
      ...new Set(
        reviewers
          .map((r) => r.trim())
          .filter(
            (r) => Boolean(r) && !r.toLowerCase().endsWith(BOT_LOGIN_SUFFIX),
          ),
      ),
    ];
    if (unique.length === 0) return;
    await rest(`/repos/${repo}/pulls/${prNumber}/requested_reviewers`, {
      method: "POST",
      body: JSON.stringify({ reviewers: unique }),
    }).catch((err) => {
      console.warn(
        `[github-client] Failed to re-request reviewers [${unique.join(", ")}]:`,
        err,
      );
    });
  }

  async function applyExclusiveStatusLabel(
    repo: string,
    issueNumber: number,
    currentLabels: string[],
    targetStatusKey: KanbanStatusKey,
  ): Promise<boolean> {
    const targetLabel = `${LABEL_PREFIX_STATUS}${targetStatusKey.toLowerCase()}`;
    const targetLower = targetLabel.toLowerCase();
    const statusLabels = currentLabels.filter((l) =>
      l.toLowerCase().startsWith(LABEL_PREFIX_STATUS),
    );
    if (
      statusLabels.length === 1 &&
      statusLabels[0].toLowerCase() === targetLower
    ) {
      return false;
    }
    await applyExclusivePrefixedLabel(
      repo,
      issueNumber,
      currentLabels,
      LABEL_PREFIX_STATUS,
      targetLabel,
    );
    return true;
  }

  async function listBoardIssueSnapshots(
    repo: string,
    board: BoardConfig,
  ): Promise<BoardIssueSnapshot[]> {
    const project = await resolveCallerBoard(repo, board);
    if (!project) {
      return [];
    }

    interface GraphQLBoardItemNode {
      id?: string;
      fieldValues?: {
        nodes?: Array<{
          name?: string | null;
          updatedAt?: string | null;
          field?: { name?: string | null } | null;
        } | null>;
      };
      content?: {
        number?: number;
        id?: string;
        title?: string;
        state?: string;
        repository?: { nameWithOwner?: string };
        labels?: { nodes?: Array<{ name?: string } | null> };
      } | null;
    }

    const snapshots: BoardIssueSnapshot[] = [];
    const targetRepoLower = repo.toLowerCase();
    const statusFieldKey = normalizeKey(board.fields.status);
    let cursor: string | null = null;

    for (let page = 0; page < MAX_BOARD_ITEMS_PAGES; page++) {
      const data: {
        node?: {
          items?: {
            pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
            nodes?: Array<GraphQLBoardItemNode | null>;
          };
        };
      } = await graphql(
        `query($projectId: ID!, $cursor: String) {
          node(id: $projectId) {
            ... on ProjectV2 {
              items(first: ${GITHUB_MAX_PER_PAGE}, after: $cursor) {
                pageInfo {
                  hasNextPage
                  endCursor
                }
                nodes {
                  id
                  fieldValues(first: ${PROJECT_V2_ITEM_FIELD_VALUES_LIMIT}) {
                    nodes {
                      ... on ProjectV2ItemFieldSingleSelectValue {
                        name
                        updatedAt
                        field {
                          ... on ProjectV2SingleSelectField {
                            name
                          }
                        }
                      }
                    }
                  }
                  content {
                    ... on Issue {
                      number
                      id
                      title
                      state
                      repository {
                        nameWithOwner
                      }
                      labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) {
                        nodes {
                          name
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }`,
        { projectId: project.id, cursor },
      );

      const itemsConn = data?.node?.items;
      for (const itemNode of itemsConn?.nodes ?? []) {
        if (!itemNode?.id || !itemNode.content?.number) continue;
        const itemRepo =
          itemNode.content.repository?.nameWithOwner?.toLowerCase() ?? "";
        if (itemRepo !== targetRepoLower) continue;

        const statusValueNode = (itemNode.fieldValues?.nodes ?? []).find(
          (fv) =>
            fv?.field?.name &&
            normalizeKey(fv.field.name) === statusFieldKey,
        );

        const labels = (itemNode.content.labels?.nodes ?? [])
          .map((l) => l?.name ?? "")
          .filter(Boolean);

        snapshots.push({
          itemId: itemNode.id,
          issueNumber: itemNode.content.number,
          issueNodeId: itemNode.content.id ?? "",
          issueTitle: itemNode.content.title ?? "",
          issueState: itemNode.content.state ?? "",
          labels,
          boardStatusOptionName: statusValueNode?.name ?? "",
          boardStatusUpdatedAt: statusValueNode?.updatedAt ?? undefined,
        });
      }

      if (!itemsConn?.pageInfo?.hasNextPage || !itemsConn.pageInfo.endCursor) {
        break;
      }
      cursor = itemsConn.pageInfo.endCursor;
    }

    return snapshots;
  }

  async function getDefaultBranch(repo: string): Promise<string> {
    const info = await rest<{ default_branch?: string }>(`/repos/${repo}`);
    if (!info?.default_branch) {
      throw new Error(`Could not resolve default branch for ${repo}.`);
    }
    return info.default_branch;
  }

  async function branchExists(repo: string, branch: string): Promise<boolean> {
    try {
      await rest(`/repos/${repo}/git/ref/heads/${encodeRefPath(branch)}`);
      return true;
    } catch (err) {
      if (hasHttpStatus(err, HTTP_STATUS_NOT_FOUND)) return false;
      throw err;
    }
  }

  async function createBranchFromBase(
    repo: string,
    params: { branch: string; baseBranch: string },
  ): Promise<{ created: boolean }> {
    const baseRef = await rest<{ object?: { sha?: string } }>(
      `/repos/${repo}/git/ref/heads/${encodeRefPath(params.baseBranch)}`,
    );
    const sha = baseRef?.object?.sha;
    if (!sha) {
      throw new Error(
        `Could not resolve SHA of base branch "${params.baseBranch}" in ${repo}.`,
      );
    }
    try {
      await rest(`/repos/${repo}/git/refs`, {
        method: "POST",
        body: JSON.stringify({ ref: `refs/heads/${params.branch}`, sha }),
      });
      return { created: true };
    } catch (err) {
      if (
        hasHttpStatus(err, HTTP_STATUS_UNPROCESSABLE_ENTITY) &&
        /already exists/i.test(err.message)
      ) {
        return { created: false };
      }
      throw err;
    }
  }

  async function findOpenPullRequest(
    repo: string,
    params: { head: string; base: string },
  ): Promise<number | null> {
    const owner = repo.split("/")[0];
    const query = new URLSearchParams({
      state: PR_STATE_OPEN,
      head: `${owner}:${params.head}`,
      base: params.base,
    });
    const pulls = await rest<Array<{ number?: number }>>(
      `/repos/${repo}/pulls?${query.toString()}`,
    );
    const match = Array.isArray(pulls)
      ? pulls.find((p) => typeof p?.number === "number")
      : undefined;
    return match?.number ?? null;
  }

  async function createPullRequest(
    repo: string,
    params: { head: string; base: string; title: string; body: string },
  ): Promise<{ number: number; html_url: string }> {
    const pr = await rest<{ number: number; html_url: string }>(
      `/repos/${repo}/pulls`,
      {
        method: "POST",
        body: JSON.stringify({
          head: params.head,
          base: params.base,
          title: params.title,
          body: params.body,
        }),
      },
    );
    return { number: pr.number, html_url: pr.html_url };
  }

    return {
      rest,
      graphql,
      ensureLabel,
      getIssue,
      listIssueComments,
      listIssueEvents,
      updateIssue,
      createIssue,
      commentIssue,
      addLabels,
      setGateLabelOnPr,
      clearGateLabelsOnPr,
      listPullRequestReviews,
      listPullRequestReviewComments,
      replyToPullRequestReviewComment,
      requestPullRequestReviewers,
      resolveCommitIdentity,
      listBoardIssueSnapshots,
      applyExclusiveStatusLabel,
      getIssueHierarchy,
      addSubIssue,
      completeParentProjectIfAllSubIssuesReleased,
      syncIssueKanban,
      getDefaultBranch,
      branchExists,
      createBranchFromBase,
      findOpenPullRequest,
      createPullRequest,
    };
}
