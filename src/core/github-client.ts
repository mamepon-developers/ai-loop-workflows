import { appendFileSync } from "node:fs";
import type {
  BoardConfig,
  GitHubComment,
  GitHubIssue,
  GitHubIssueEvent,
  GitHubLabel,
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

export function createGitHubClient(token?: string): GitHubClient {
  if (!token) {
    throw new Error(
      "GitHub token is required. Configure GH_APP_ID + GH_APP_PRIVATE_KEY (recommended) or PROJECT_PAT.",
    );
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ai-loop-workflows-engine",
  };

  async function rest<T = unknown>(
    path: string,
    options: RequestInit = {},
  ): Promise<T> {
    const res = await fetch(`https://api.github.com${path}`, {
      ...options,
      headers: {
        ...headers,
        ...((options.headers as Record<string, string> | undefined) ?? {}),
      },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(
        `GitHub REST ${options.method ?? "GET"} ${path} failed (${res.status}): ${body}`,
      );
    }
    if (res.status === 204) return null as T;
    return (await res.json()) as T;
  }

  async function graphql<T = Record<string, unknown>>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers,
      body: JSON.stringify({ query, variables }),
    });
    const json = (await res.json()) as { data?: T; errors?: unknown };
    if (!res.ok || json.errors || !json.data) {
      throw new Error(
        `GitHub GraphQL error: ${JSON.stringify(json.errors ?? json)}`,
      );
    }
    return json.data;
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
    const res = await fetch(
      `https://api.github.com/repos/${repo}/issues/${issueNumber}/events?per_page=100`,
      { headers },
    );
    if (!res.ok) {
      return [];
    }
    const linkHeader = res.headers.get("link") ?? "";
    const lastMatch = linkHeader.match(/<([^>]+)>;\s*rel="last"/);
    if (lastMatch?.[1]) {
      const lastRes = await fetch(lastMatch[1], { headers });
      if (lastRes.ok) {
        return (await lastRes.json()) as GitHubIssueEvent[];
      }
    }
    return (await res.json()) as GitHubIssueEvent[];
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
    resolveCommitIdentity,
    syncIssueKanban,
  };
}
