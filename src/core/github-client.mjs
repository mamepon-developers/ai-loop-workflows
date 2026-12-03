import { appendFileSync } from "node:fs";

const LABEL_COLORS = {
  "status:backlog": "cfd3d7",
  "status:inprogress": "1d76db",
  "status:review": "fbca04",
  "status:release": "5319e7",
  "status:done": "0e8a16",
  "impact:low": "c2e0c6",
  "impact:medium": "fef2c0",
  "impact:high": "f9d0c4",
  "severity:low": "bfdadc",
  "severity:medium": "f9c513",
  "severity:high": "d93f0b",
  "auto-release:eligible": "0e8a16",
  "auto-release:blocked": "d93f0b",
  "ai-discovered": "0052cc",
};

export function setActionOutput(key, value) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  }
}

export function createGitHubClient(token) {
  if (!token) {
    throw new Error("GitHub token is required to initialize GitHubClient.");
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ai-loop-workflows-engine",
  };

  async function rest(path, options = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      ...options,
      headers: { ...headers, ...(options.headers ?? {}) },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(
        `GitHub REST ${options.method ?? "GET"} ${path} failed (${res.status}): ${body}`,
      );
    }
    if (res.status === 204) return null;
    return res.json();
  }

  async function graphql(query, variables = {}) {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers,
      body: JSON.stringify({ query, variables }),
    });
    const json = await res.json();
    if (!res.ok || json.errors) {
      throw new Error(
        `GitHub GraphQL error: ${JSON.stringify(json.errors ?? json)}`,
      );
    }
    return json.data;
  }

  async function ensureLabel(repo, labelName) {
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

  async function getIssue(repo, issueNumber) {
    return rest(`/repos/${repo}/issues/${issueNumber}`);
  }

  async function updateIssue(repo, issueNumber, payload) {
    return rest(`/repos/${repo}/issues/${issueNumber}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  async function createIssue(repo, { title, body = "", labels = [] }) {
    for (const l of labels) {
      await ensureLabel(repo, l);
    }
    return rest(`/repos/${repo}/issues`, {
      method: "POST",
      body: JSON.stringify({ title, body, labels }),
    });
  }

  async function commentIssue(repo, issueOrPrNumber, body) {
    return rest(`/repos/${repo}/issues/${issueOrPrNumber}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  }

  async function setGateLabelOnPr(repo, prNumber, eligible) {
    await ensureLabel(repo, "auto-release:eligible");
    await ensureLabel(repo, "auto-release:blocked");
    const pr = await getIssue(repo, prNumber);
    const current = pr.labels.map((l) => (typeof l === "string" ? l : l.name));
    const filtered = current.filter((l) => !l.startsWith("auto-release:"));
    filtered.push(eligible ? "auto-release:eligible" : "auto-release:blocked");
    await rest(`/repos/${repo}/issues/${prNumber}/labels`, {
      method: "PUT",
      body: JSON.stringify({ labels: filtered }),
    });
  }

  async function resolveProjectV2(owner, number) {
    const fragment = `
      id
      title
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
    try {
      const userRes = await graphql(
        `query($owner: String!, $number: Int!) {
          user(login: $owner) { projectV2(number: $number) { ${fragment} } }
        }`,
        { owner, number },
      );
      if (userRes?.user?.projectV2) return userRes.user.projectV2;
    } catch {
      // Fallback to organization
    }
    const orgRes = await graphql(
      `query($owner: String!, $number: Int!) {
        organization(login: $owner) { projectV2(number: $number) { ${fragment} } }
      }`,
      { owner, number },
    );
    return orgRes?.organization?.projectV2 ?? null;
  }

  function normalizeKey(str) {
    return String(str).toLowerCase().replace(/[\s_-]+/g, "");
  }

  async function syncIssueKanban({
    repo,
    issueNumber,
    projectOwner,
    projectNumber,
    status = "",
    impact = "",
    severity = "",
  }) {
    const issue = await getIssue(repo, issueNumber);
    const currentLabels = issue.labels.map((l) =>
      typeof l === "string" ? l : l.name,
    );
    let nextLabels = [...currentLabels];

    if (status) {
      const lbl = `status:${status.toLowerCase()}`;
      await ensureLabel(repo, lbl);
      nextLabels = nextLabels.filter((l) => !l.startsWith("status:")).concat(lbl);
    }
    if (impact) {
      const lbl = `impact:${impact.toLowerCase()}`;
      await ensureLabel(repo, lbl);
      nextLabels = nextLabels.filter((l) => !l.startsWith("impact:")).concat(lbl);
    }
    if (severity) {
      const lbl = `severity:${severity.toLowerCase()}`;
      await ensureLabel(repo, lbl);
      nextLabels = nextLabels
        .filter((l) => !l.startsWith("severity:"))
        .concat(lbl);
    }

    const changed =
      nextLabels.length !== currentLabels.length ||
      nextLabels.some((l) => !currentLabels.includes(l));

    if (changed) {
      await rest(`/repos/${repo}/issues/${issueNumber}/labels`, {
        method: "PUT",
        body: JSON.stringify({ labels: nextLabels }),
      });
    }

    const parsedProjectNum = projectNumber ? Number(projectNumber) : null;
    if (!parsedProjectNum) {
      return { issue, projectItemId: null };
    }

    const owner = projectOwner || repo.split("/")[0];
    const project = await resolveProjectV2(owner, parsedProjectNum);
    if (!project) {
      console.warn(`[github-client] Project v2 #${parsedProjectNum} not found under "${owner}".`);
      return { issue, projectItemId: null };
    }

    const addData = await graphql(
      `mutation($projectId: ID!, $contentId: ID!) {
        addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
          item { id }
        }
      }`,
      { projectId: project.id, contentId: issue.node_id },
    );
    const itemId = addData.addProjectV2ItemById.item.id;

    for (const [fieldName, optionValue] of [
      ["Status", status],
      ["Impact", impact],
      ["Severity", severity],
    ]) {
      if (!optionValue) continue;
      const field = project.fields.nodes.find(
        (f) => f?.name && normalizeKey(f.name) === normalizeKey(fieldName),
      );
      const option = field?.options?.find(
        (o) => normalizeKey(o.name) === normalizeKey(optionValue),
      );
      if (!field || !option) continue;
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

  return {
    rest,
    graphql,
    ensureLabel,
    getIssue,
    updateIssue,
    createIssue,
    commentIssue,
    setGateLabelOnPr,
    syncIssueKanban,
  };
}
