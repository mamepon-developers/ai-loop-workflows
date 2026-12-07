/**
 * Workflow default values (branches, PR titles, guardrails, Claude CLI, GitHub API).
 * Values mirror `src/core/constants.ts` exactly; this module must not depend on `src/`.
 */
export const AI_ISSUE_BRANCH_PREFIX = "ai/issue-";
export const AI_PROJECT_BRANCH_PREFIX = "ai/project-";
export const BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER = "{{ISSUE_NUMBER}}";
export const DEFAULT_PROJECT_BASE_BRANCH_PATTERN = `${AI_PROJECT_BRANCH_PREFIX}${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER}`;
export const DEFAULT_ISSUE_BRANCH_PATTERN = `${AI_ISSUE_BRANCH_PREFIX}${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER}`;

export const DEFAULT_ISSUE_PR_TITLE_TEMPLATE = "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})";
export const DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE =
  "Project #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ";

export const DEFAULT_MAX_CHANGED_FILES = 12;
export const DEFAULT_MAX_CHANGED_LINES = 400;
export const DEFAULT_MAX_REVIEW_ITERATIONS = 3;
export const DEFAULT_AUTO_REBASE_ON_CONFLICT = true;
export const DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES = 2;
export const DEFAULT_PROTECTED_GLOBS: readonly string[] = [
  ".github/**", "**/Dockerfile", "package.json", "pnpm-lock.yaml", "package-lock.json",
];

export const CLAUDE_TOOLS_READONLY = "Read,Glob,Grep";
export const CLAUDE_TOOLS_JUDGE = "Read,Grep";
export const CLAUDE_TOOLS_AGENT_WRITE = "Read,Write,Edit,MultiEdit,Glob,Grep,Bash";

export const CLAUDE_MAX_TURNS = {
  DEFAULT_JSON: 12, SPEC_WRITER: 15, PROJECT_DECOMPOSER: 20, IMPLEMENTER: 25, PR_REVISER: 25,
  CONFLICT_RESOLVER: 15, ACCEPTANCE_CHECKER: 6, REVISION_SUMMARIZER: 6, REVIEW_JUDGE: 8, ISSUE_DISCOVERER: 12,
} as const;

export const RETRYABLE_HTTP_STATUS_CODES = [408, 429, 500, 502, 503, 504] as const;
export const DEFAULT_GITHUB_MAX_RETRIES = 3;
export const DEFAULT_GITHUB_RETRY_BASE_DELAY_MS = 1_000;
export const DEFAULT_GITHUB_RETRY_MAX_DELAY_MS = 15_000;

export const GITHUB_MAX_PER_PAGE = 100;
export const SUB_ISSUES_QUERY_LIMIT = 100;
export const RELEASE_ISSUES_QUERY_LIMIT = 10;
export const AI_BACKLOG_ISSUES_QUERY_LIMIT = 20;
export const RECENT_ISSUES_DISCOVERY_LIMIT = 25;
export const PROJECT_V2_FIELDS_QUERY_LIMIT = 50;
export const PROJECT_V2_ITEM_FIELD_VALUES_LIMIT = 20;
export const PROJECT_V2_ISSUE_LABELS_LIMIT = 50;
export const MAX_BOARD_ITEMS_PAGES = 10;
export const REPO_PROJECTS_V2_QUERY_LIMIT = 20;
