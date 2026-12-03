#!/usr/bin/env node
/**
 * Synchronizes Issue exclusive labels (status:*, impact:*, severity:*)
 * and GitHub Projects v2 single-select fields (Status, Impact, Severity).
 * Zero external dependencies — runs on Node.js 20/22/24 built-in fetch.
 */

import { appendFileSync } from "node:fs";

const TOKEN = process.env.SYNC_TOKEN;
const REPO = process.env.SYNC_REPO;
const ISSUE_NUMBER = Number(process.env.SYNC_ISSUE_NUMBER);
const PROJECT_NUMBER = process.env.SYNC_PROJECT_NUMBER
  ? Number(process.env.SYNC_PROJECT_NUMBER)
  : null;
const [REPO_OWNER, REPO_NAME] = (REPO ?? "").split("/");
const PROJECT_OWNER = process.env.SYNC_PROJECT_OWNER || REPO_OWNER;

const TARGET_STATUS = (process.env.SYNC_STATUS || "").trim();
const TARGET_IMPACT = (process.env.SYNC_IMPACT || "").trim();
const TARGET_SEVERITY = (process.env.SYNC_SEVERITY || "").trim();

if (!TOKEN || !REPO_OWNER || !REPO_NAME || !ISSUE_NUMBER) {
  console.error(
    "Missing required env vars: SYNC_TOKEN, SYNC_REPO, or SYNC_ISSUE_NUMBER",
  );
  process.exit(1);
}

const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: "application/vnd.github+json",
  "Content-Type": "application/json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "ai-loop-workflows-project-sync",
};

async function ghRest(path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: { ...HEADERS, ...(options.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub REST ${options.method ?? "GET"} ${path} failed (${res.status}): ${body}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

async function ghGraphQL(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) {
    throw new Error(`GitHub GraphQL error: ${JSON.stringify(json.errors ?? json)}`);
  }
  return json.data;
}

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
};

async function ensureLabelExists(labelName) {
  try {
    await ghRest(`/repos/${REPO_OWNER}/${REPO_NAME}/labels/${encodeURIComponent(labelName)}`);
  } catch {
    const color = LABEL_COLORS[labelName] ?? "ededed";
    await ghRest(`/repos/${REPO_OWNER}/${REPO_NAME}/labels`, {
      method: "POST",
      body: JSON.stringify({ name: labelName, color }),
    }).catch(() => {});
  }
}

async function syncExclusiveLabels() {
  const issue = await ghRest(
    `/repos/${REPO_OWNER}/${REPO_NAME}/issues/${ISSUE_NUMBER}`,
  );
  const currentLabels = issue.labels.map((l) =>
    typeof l === "string" ? l : l.name,
  );

  let nextLabels = [...currentLabels];

  if (TARGET_STATUS) {
    const label = `status:${TARGET_STATUS.toLowerCase()}`;
    await ensureLabelExists(label);
    nextLabels = nextLabels.filter((l) => !l.startsWith("status:"));
    nextLabels.push(label);
  }
  if (TARGET_IMPACT) {
    const label = `impact:${TARGET_IMPACT.toLowerCase()}`;
    await ensureLabelExists(label);
    nextLabels = nextLabels.filter((l) => !l.startsWith("impact:"));
    nextLabels.push(label);
  }
  if (TARGET_SEVERITY) {
    const label = `severity:${TARGET_SEVERITY.toLowerCase()}`;
    await ensureLabelExists(label);
    nextLabels = nextLabels.filter((l) => !l.startsWith("severity:"));
    nextLabels.push(label);
  }

  const changed =
    nextLabels.length !== currentLabels.length ||
    nextLabels.some((l) => !currentLabels.includes(l));

  if (changed) {
    await ghRest(
      `/repos/${REPO_OWNER}/${REPO_NAME}/issues/${ISSUE_NUMBER}/labels`,
      {
        method: "PUT",
        body: JSON.stringify({ labels: nextLabels }),
      },
    );
    console.log(
      `[project-sync] Updated Issue #${ISSUE_NUMBER} labels -> [${nextLabels.join(", ")}]`,
    );
  } else {
    console.log(
      `[project-sync] Issue #${ISSUE_NUMBER} labels already up to date.`,
    );
  }

  return issue.node_id;
}

async function resolveProjectV2(owner, number) {
  const projectFieldsFragment = `
    id
    title
    fields(first: 50) {
      nodes {
        ... on ProjectV2SingleSelectField {
          id
          name
          options {
            id
            name
          }
        }
      }
    }
  `;

  try {
    const data = await ghGraphQL(
      `query($owner: String!, $number: Int!) {
        user(login: $owner) {
          projectV2(number: $number) { ${projectFieldsFragment} }
        }
      }`,
      { owner, number },
    );
    if (data?.user?.projectV2) return data.user.projectV2;
  } catch {
    // Fallback to organization query
  }

  const orgData = await ghGraphQL(
    `query($owner: String!, $number: Int!) {
      organization(login: $owner) {
        projectV2(number: $number) { ${projectFieldsFragment} }
      }
    }`,
    { owner, number },
  );
  return orgData?.organization?.projectV2 ?? null;
}

function normalizeKey(str) {
  return str.toLowerCase().replace(/[\s_-]+/g, "");
}

async function updateSingleSelectField(project, itemId, fieldName, optionName) {
  if (!optionName) return;
  const field = project.fields.nodes.find(
    (f) => f?.name && normalizeKey(f.name) === normalizeKey(fieldName),
  );
  if (!field) {
    console.warn(
      `[project-sync] Field "${fieldName}" not found on Project "${project.title}". Skipping.`,
    );
    return;
  }
  const option = field.options?.find(
    (o) => normalizeKey(o.name) === normalizeKey(optionName),
  );
  if (!option) {
    console.warn(
      `[project-sync] Option "${optionName}" not found in field "${field.name}" (available: ${field.options?.map((o) => o.name).join(", ")}). Skipping.`,
    );
    return;
  }

  await ghGraphQL(
    `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(input: {
        projectId: $projectId
        itemId: $itemId
        fieldId: $fieldId
        value: { singleSelectOptionId: $optionId }
      }) {
        projectV2Item { id }
      }
    }`,
    {
      projectId: project.id,
      itemId,
      fieldId: field.id,
      optionId: option.id,
    },
  );
  console.log(
    `[project-sync] Set Project "${project.title}" field "${field.name}" = "${option.name}"`,
  );
}

async function main() {
  const issueNodeId = await syncExclusiveLabels();

  if (!PROJECT_NUMBER) {
    console.log(
      "[project-sync] PROJECT_NUMBER not configured; skipped GitHub Projects v2 GraphQL sync.",
    );
    return;
  }

  const project = await resolveProjectV2(PROJECT_OWNER, PROJECT_NUMBER);
  if (!project) {
    console.warn(
      `[project-sync] Could not find Project v2 #${PROJECT_NUMBER} under "${PROJECT_OWNER}".`,
    );
    return;
  }

  const addData = await ghGraphQL(
    `mutation($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
        item { id }
      }
    }`,
    { projectId: project.id, contentId: issueNodeId },
  );

  const itemId = addData.addProjectV2ItemById.item.id;
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `project_item_id=${itemId}\n`);
  }

  await updateSingleSelectField(project, itemId, "Status", TARGET_STATUS);
  await updateSingleSelectField(project, itemId, "Impact", TARGET_IMPACT);
  await updateSingleSelectField(project, itemId, "Severity", TARGET_SEVERITY);
}

main().catch((err) => {
  console.error("[project-sync] Fatal error:", err);
  process.exit(1);
});
