#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./.github/scripts/setup-board.sh [owner/repo] [project_number] ["Project Title"]
#
# Creates or updates a GitHub Projects v2 Kanban board (User or Organization),
# links it to the target repository, and configures the 8 Status options and
# Impact / Severity single-select fields with standard colors:
#   - Project    : ORANGE
#   - Backlog    : GRAY
#   - Ready      : BLUE
#   - InProgress : GREEN
#   - InReview   : YELLOW
#   - Release    : PURPLE
#   - Wait       : RED
#   - Done       : PINK
#
# Board layout view ("Kanban") is created automatically via the REST API
# (POST /orgs/{org}|/users/{user_id} /projectsV2/{number}/views, layout=board)
# unless a BOARD_LAYOUT view already exists. Override the name with the
# BOARD_VIEW_NAME env var. If the API call fails, a warning with manual steps
# ("+ New view" → "Board") is printed and the script still exits 0.
# The default "View 1" (table layout) cannot be changed via API and remains.
#
# Prerequisites:
#   `gh` CLI authenticated with `repo` and `project` scopes (or GitHub App token in GH_TOKEN).

CONFIG_FILE=".github/ai-loop.config.json"
REPO="${1:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"

if [ -z "$REPO" ]; then
  echo "Usage: $0 <owner/repo> [project_number] [project_title]" >&2
  exit 1
fi

REPO_OWNER="${REPO%%/*}"
REPO_NAME="${REPO##*/}"

CFG_OWNER=""
CFG_NUMBER=""
if [ -f "$CONFIG_FILE" ]; then
  CFG_OWNER="$(node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(c?.board?.owner || ""));' "$CONFIG_FILE")"
  CFG_NUMBER="$(node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(String(c?.board?.projectNumber || ""));' "$CONFIG_FILE")"
fi

BOARD_OWNER="${CFG_OWNER:-$REPO_OWNER}"
if [ -z "$BOARD_OWNER" ] || [[ "$BOARD_OWNER" == "<"* ]]; then
  BOARD_OWNER="$REPO_OWNER"
fi
PROJECT_NUMBER="${2:-$CFG_NUMBER}"
PROJECT_TITLE="${3:-${REPO_NAME} Kanban}"

echo "Configuring GitHub Projects v2 Kanban for ${REPO} (owner: ${BOARD_OWNER})..."

export REPO_OWNER REPO_NAME BOARD_OWNER PROJECT_NUMBER PROJECT_TITLE

node --input-type=module <<'EOF'
import { execFileSync } from "node:child_process";

const repoOwner = process.env.REPO_OWNER;
const repoName = process.env.REPO_NAME;
const boardOwner = process.env.BOARD_OWNER;
const targetProjectNumber = process.env.PROJECT_NUMBER
  ? Number(process.env.PROJECT_NUMBER)
  : null;
const projectTitle = process.env.PROJECT_TITLE || `${repoName} Kanban`;
const boardViewName = process.env.BOARD_VIEW_NAME || "Kanban";

function graphql(query, variables = {}) {
  const inputPayload = { query, variables };
  const out = execFileSync("gh", ["api", "graphql", "--input", "-"], {
    input: JSON.stringify(inputPayload),
    encoding: "utf8",
  });
  const parsed = JSON.parse(out);
  if (parsed.errors?.length) {
    throw new Error(JSON.stringify(parsed.errors, null, 2));
  }
  return parsed.data;
}

const repoData = graphql(
  `query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      id
      owner { id __typename login }
    }
  }`,
  { owner: repoOwner, name: repoName },
);
const repositoryId = repoData.repository.id;

let ownerId = repoData.repository.owner.id;
let ownerType = repoData.repository.owner.__typename;
if (boardOwner.toLowerCase() !== repoOwner.toLowerCase()) {
  try {
    const orgData = graphql(
      `query($login: String!) { organization(login: $login) { id } }`,
      { login: boardOwner },
    );
    if (orgData?.organization?.id) {
      ownerId = orgData.organization.id;
      ownerType = "Organization";
    }
  } catch {
    const userData = graphql(
      `query($login: String!) { user(login: $login) { id } }`,
      { login: boardOwner },
    );
    ownerId = userData.user.id;
    ownerType = "User";
  }
}

const projectFragment = `
  id
  number
  title
  url
  views(first: 20) {
    nodes { id name layout }
  }
  fields(first: 50) {
    nodes {
      ... on ProjectV2SingleSelectField {
        id
        name
        options { id name color description }
      }
    }
  }
`;

let project = null;
if (targetProjectNumber) {
  try {
    if (ownerType === "Organization") {
      const d = graphql(
        `query($login: String!, $num: Int!) {
          organization(login: $login) { projectV2(number: $num) { ${projectFragment} } }
        }`,
        { login: boardOwner, num: targetProjectNumber },
      );
      project = d?.organization?.projectV2 ?? null;
    } else {
      const d = graphql(
        `query($login: String!, $num: Int!) {
          user(login: $login) { projectV2(number: $num) { ${projectFragment} } }
        }`,
        { login: boardOwner, num: targetProjectNumber },
      );
      project = d?.user?.projectV2 ?? null;
    }
  } catch {
    project = null;
  }
}

if (!project) {
  console.log(`Creating new Project v2 "${projectTitle}" under ${boardOwner}...`);
  const created = graphql(
    `mutation($ownerId: ID!, $title: String!, $repositoryId: ID!) {
      createProjectV2(input: { ownerId: $ownerId, title: $title, repositoryId: $repositoryId }) {
        projectV2 { ${projectFragment} }
      }
    }`,
    { ownerId, title: projectTitle, repositoryId },
  );
  project = created.createProjectV2.projectV2;
} else {
  console.log(`Updating existing Project #${project.number} ("${project.title}")...`);
  try {
    graphql(
      `mutation($projectId: ID!, $repositoryId: ID!) {
        linkProjectV2ToRepository(input: { projectId: $projectId, repositoryId: $repositoryId }) {
          repository { id }
        }
      }`,
      { projectId: project.id, repositoryId },
    );
  } catch {
    // Already linked
  }
}

const desiredFields = [
  {
    name: "Status",
    options: [
      { name: "Project", color: "ORANGE", description: "Parent project umbrella issue; decomposed into child sub-issues when AI-labeled" },
      { name: "Backlog", color: "GRAY", description: "AI specification research / backlog" },
      { name: "Ready", color: "BLUE", description: "Approved by human; triggers AI Implementer for AI-tagged issues" },
      { name: "InProgress", color: "GREEN", description: "AI implementation and quality gates in progress" },
      { name: "InReview", color: "YELLOW", description: "PR created; AI diff review gate and human approval" },
      { name: "Release", color: "PURPLE", description: "Auto-merged upon human approval; completion state for child/standalone tasks" },
      { name: "Wait", color: "RED", description: "Escalated for human judgment or error resolution" },
      { name: "Done", color: "PINK", description: "Completion state for Project parent issues (moved when the integration PR is merged, or on manual Close)" },
    ],
  },
  {
    name: "Impact",
    options: [
      { name: "Low", color: "GREEN", description: "System Impact: Low" },
      { name: "Medium", color: "YELLOW", description: "System Impact: Medium" },
      { name: "High", color: "RED", description: "System Impact: High" },
    ],
  },
  {
    name: "Severity",
    options: [
      { name: "Low", color: "GREEN", description: "Business/Functional Severity: Low" },
      { name: "Medium", color: "YELLOW", description: "Business/Functional Severity: Medium" },
      { name: "High", color: "RED", description: "Business/Functional Severity: High" },
    ],
  },
];

const normalize = (s) => s.toLowerCase().replace(/[\s_-]+/g, "");

for (const spec of desiredFields) {
  const existing = (project.fields?.nodes ?? []).find(
    (f) => f?.name && normalize(f.name) === normalize(spec.name),
  );

  if (existing?.id) {
    const mergedOptions = spec.options.map((opt) => {
      const prev = (existing.options ?? []).find(
        (o) => normalize(o.name) === normalize(opt.name),
      );
      return prev?.id ? { id: prev.id, ...opt } : opt;
    });
    graphql(
      `mutation($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
        updateProjectV2Field(input: { fieldId: $fieldId, singleSelectOptions: $options }) {
          projectV2Field { ... on ProjectV2SingleSelectField { id name } }
        }
      }`,
      { fieldId: existing.id, options: mergedOptions },
    );
    console.log(`  ✔ Updated field "${spec.name}" (${spec.options.map((o) => `${o.name}:${o.color}`).join(", ")})`);
  } else {
    graphql(
      `mutation($projectId: ID!, $name: String!, $options: [ProjectV2SingleSelectFieldOptionInput!]) {
        createProjectV2Field(input: {
          projectId: $projectId,
          name: $name,
          dataType: SINGLE_SELECT,
          singleSelectOptions: $options
        }) {
          projectV2Field { ... on ProjectV2SingleSelectField { id name } }
        }
      }`,
      { projectId: project.id, name: spec.name, options: spec.options },
    );
    console.log(`  ✔ Created field "${spec.name}" (${spec.options.map((o) => `${o.name}:${o.color}`).join(", ")})`);
  }
}

// GraphQL has no mutation to create/update Projects v2 views, and the default
// "View 1" is always TABLE_LAYOUT. Add a Board layout view via the REST API.
function ensureBoardView() {
  const views = project.views?.nodes ?? [];
  const existingBoard = views.find((v) => v?.layout === "BOARD_LAYOUT");
  if (existingBoard) {
    console.log(`  ✔ Board view already exists ("${existingBoard.name}")`);
    return;
  }

  try {
    let ownerPath;
    if (ownerType === "Organization") {
      ownerPath = `/orgs/${encodeURIComponent(boardOwner)}`;
    } else {
      const userId = execFileSync(
        "gh",
        ["api", `/users/${encodeURIComponent(boardOwner)}`, "-q", ".id"],
        { encoding: "utf8" },
      ).trim();
      if (!userId) throw new Error(`Could not resolve user id for ${boardOwner}`);
      ownerPath = `/users/${userId}`;
    }
    const viewsPath = `${ownerPath}/projectsV2/${project.number}/views`;
    execFileSync(
      "gh",
      [
        "api", "-X", "POST", viewsPath,
        "-H", "X-GitHub-Api-Version: 2022-11-28",
        "-f", `name=${boardViewName}`,
        "-f", "layout=board",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    console.log(`  ✔ Created board view "${boardViewName}"`);
  } catch (err) {
    const reason = String(err?.stderr || err?.message || err).trim();
    console.warn(
      `  ⚠ Board view could not be created automatically (${reason}).\n` +
        `    Open ${project.url}, click "+ New view" → "Board", and name it "${boardViewName}".\n` +
        `    The Board layout groups columns by the Status field by default.`,
    );
  }
}

ensureBoardView();

console.log(`Board configured successfully: ${project.url} (projectNumber: ${project.number})`);
console.log(
  `  Next step: Open ${project.url} → "..." (top-right) → "Workflows", and enable:\n` +
    `    1. "Auto-add to project" (repository: ${repoOwner}/${repoName}, filter: is:issue is:open)\n` +
    `    2. "Item added to project" (Set value → Status: Backlog)\n` +
    `  Then disable (turn OFF) the following built-in workflows:\n` +
    `    - "Item closed"\n` +
    `    - "Pull request merged"\n` +
    `    - "Code review approved"\n` +
    `    - "Code changes requested"\n` +
    `    (If left ON, they overwrite the Status set by ai-loop's label sync,\n` +
    `     e.g. "Release" on issue close or "Wait" on errors.)`,
);
EOF
