import { appendFileSync } from "node:fs";
import type {
  BoardConfig,
  GitHubComment,
  GitHubIssue,
  GitHubIssueEvent,
  GitHubLabel,
  GitHubPullRequestReview,
  GitHubPullRequestReviewComment,
  KanbanSyncParams,
  KanbanSyncResult,
} from "../types/domain.ts";

const LABEL_COLORS: Record<string, string> = {
  AI: "7057ff",
  "status:backlog": "cfd3d7",
  "status:ready": "0969da",
  "status:inprogress": "1a7f37",
  "status:inreview": "fbca04",
  "status:release": "8250df",
  "status:wait": "cf222e",
  "status:done": "f778ba",
  "impact:low": "c2e0c6",
  "impact:medium": "fef2c0",
  "impact:high": "f9d0c4",
  "severity:low": "bfdadc",
  "severity:medium": "f9c513",
  "severity:high": "d93f0b",
  "auto-release:eligible": "0e8a16",
  "auto-release:blocked": "d93f0b",
  "ai-discovered": "0052cc",
  "human-decision-required": "b60205",
};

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
  requestPullRequestReviewers: (
    repo: string,
    prNumber: number,
    reviewers: string[],
  ) => Promise<void>;
  resolveCommitIdentity: (
    appSlug?: string,
  ) => Promise<{ name: string; email: string }>;
  syncIssueKanban: (params: KanbanSyncParams) => Promise<KanbanSyncResult>;
}

export function formatGitHubNoreplyIdentity(actor: {
  id?: number;
  login: string;
}): { name: string; email: string } {
  const name = actor.login.trim();
  const email =
    typeof actor.id === "number" && actor.id > 0
      ? `${actor.id}+${name}@users.noreply.github.com`
      : `${name}@users.noreply.github.com`;
  return { name, email };
}

export interface GitHubClientOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

const TRANSIENT_GRAPHQL_MESSAGE_RE =
  /something went wrong while executing your query|service unavailable|bad gateway|gateway timeout|timed? out|internal server error|temporarily unavailable|secondary rate limit|abuse detection/i;

const TRANSIENT_GRAPHQL_TYPES = new Set([
  "INTERNAL",
  "SERVICE_UNAVAILABLE",
  "RATE_LIMITED",
]);

export function isRetryableHttpStatus(status: number, bodyText = ""): boolean {
  if (RETRYABLE_HTTP_STATUSES.has(status)) {
    return true;
  }
  if (status === 403 && /secondary rate limit/i.test(bodyText)) {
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
      return Math.min(retryAfterSec * 1000, maxDelayMs);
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

  const maxRetries = clientOptions.maxRetries ?? 3;
  const baseDelayMs = clientOptions.baseDelayMs ?? 1000;
  const maxDelayMs = clientOptions.maxDelayMs ?? 15000;
  const fetchFn = clientOptions.fetchImpl ?? fetch;
  const sleepFn =
    clientOptions.sleepImpl ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const randomFn = clientOptions.randomImpl ?? Math.random;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ai-loop-workflows-engine",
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
        const bodyText = res.status === 204 ? "" : await res.text();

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
      `https://api.github.com${path}`,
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
      throw new Error(
        `GitHub REST ${method} ${path} failed (${res.status}): ${bodyText}`,
      );
    }
    if (res.status === 204 || !bodyText) return null as T;
    return JSON.parse(bodyText) as T;
  }

  async function graphql<T = Record<string, unknown>>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const { res, bodyText } = await requestWithRetry(
        "https://api.github.com/graphql",
        {
          method: "POST",
          headers,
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
          `GitHub GraphQL error (${res.status}): ${bodyText.slice(0, 500)}`,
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
      const color = LABEL_COLORS[labelName] ?? "ededed";
      await rest(`/repos/${repo}/labels`, {
        method: "POST",
        body: JSON.stringify({ name: labelName, color }),
      }).catch(() => {});
    }
  }

  async function getIssue(
    repo: string,
    issueNumber: number,
  ): Promise<GitHubIssue> {
    return rest<GitHubIssue>(`/repos/${repo}/issues/${issueNumber}`);
  }

  async function listIssueEvents(
    repo: string,
    issueNumber: number,
  ): Promise<GitHubIssueEvent[]> {
    const firstPath = `/repos/${repo}/issues/${issueNumber}/events?per_page=100`;
    const { res, bodyText } = await requestWithRetry(
      `https://api.github.com${firstPath}`,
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
    await ensureLabel(repo, "auto-release:eligible");
    await ensureLabel(repo, "auto-release:blocked");
    const pr = await getIssue(repo, prNumber);
    const current = extractLabelNames(pr.labels);
    const filtered = current.filter((l) => !l.startsWith("auto-release:"));
    filtered.push(eligible ? "auto-release:eligible" : "auto-release:blocked");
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
      fields(first: 50) {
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
            projectsV2(first: 20) {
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
        "status:",
        `status:${statusKey.toLowerCase()}`,
      );
    }
    if (impact) {
      await applyExclusivePrefixedLabel(
        repo,
        issueNumber,
        currentLabels,
        "impact:",
        `impact:${impact.toLowerCase()}`,
      );
    }
    if (severity) {
      await applyExclusivePrefixedLabel(
        repo,
        issueNumber,
        currentLabels,
        "severity:",
        `severity:${severity.toLowerCase()}`,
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
      return { issue, projectItemId: null };
    }

    const addData = await graphql<{
      addProjectV2ItemById: { item: { id: string } };
    }>(
      `mutation($projectId: ID!, $contentId: ID!) {
        addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
          item { id }
        }
      }`,
      { projectId: project.id, contentId: issue.node_id },
    );
    const itemId = addData.addProjectV2ItemById.item.id;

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

    return { issue, projectItemId: itemId };
  }

  async function resolveCommitIdentity(
    appSlug?: string,
  ): Promise<{ name: string; email: string }> {
    const cleanSlug = appSlug?.trim();
    if (cleanSlug) {
      const botLogin = cleanSlug.endsWith("[bot]")
        ? cleanSlug
        : `${cleanSlug}[bot]`;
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
      name: "ai-loop-bot",
      email: "ai-loop-bot@users.noreply.github.com",
    };
  }

  async function clearGateLabelsOnPr(
    repo: string,
    prNumber: number,
  ): Promise<void> {
    const pr = await getIssue(repo, prNumber);
    const current = extractLabelNames(pr.labels);
    const gateLabels = current.filter((l) =>
      l.toLowerCase().startsWith("auto-release:"),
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
      `/repos/${repo}/pulls/${prNumber}/reviews?per_page=100`,
    );
  }

  async function listPullRequestReviewComments(
    repo: string,
    prNumber: number,
  ): Promise<GitHubPullRequestReviewComment[]> {
    return rest<GitHubPullRequestReviewComment[]>(
      `/repos/${repo}/pulls/${prNumber}/comments?per_page=100`,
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
          .filter((r) => Boolean(r) && !r.toLowerCase().endsWith("[bot]")),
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

  return {
    rest,
    graphql,
    ensureLabel,
    getIssue,
    listIssueEvents,
    updateIssue,
    createIssue,
    commentIssue,
    addLabels,
    setGateLabelOnPr,
    clearGateLabelsOnPr,
    listPullRequestReviews,
    listPullRequestReviewComments,
    requestPullRequestReviewers,
    resolveCommitIdentity,
    syncIssueKanban,
  };
}
