/**
 * Repository & workflow file path / branch conventions
 */
export const DEFAULT_CONFIG_PATH = ".github/ai-loop.config.json";
export const DEFAULT_BASE_BRANCH = "develop";
export const DEFAULT_GUARDRAIL_BASE_REF = `origin/${DEFAULT_BASE_BRANCH}`;
export const DEFAULT_GUARDRAIL_HEAD_REF = "HEAD";
export const DEFAULT_GUARDRAIL_REPORT_PATH = "/tmp/guardrail-report.json";
export const DEFAULT_TEMP_DIR = "/tmp";
export const AI_ISSUE_BRANCH_PREFIX = "ai/issue-";
export const AI_PROJECT_BRANCH_PREFIX = "ai/project-";
/** Placeholder replaced with the Issue number when expanding branch name patterns. */
export const BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER = "{{ISSUE_NUMBER}}";
export const DEFAULT_PROJECT_BASE_BRANCH_PATTERN = `${AI_PROJECT_BRANCH_PREFIX}${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER}`;
export const DEFAULT_ISSUE_BRANCH_PATTERN = `${AI_ISSUE_BRANCH_PREFIX}${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER}`;
/** Default title template for PRs created from a single Issue. */
export const DEFAULT_ISSUE_PR_TITLE_TEMPLATE = "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})";
/** Default title template for Project integration PRs (integration branch → default branch). */
export const DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE =
  "Project #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ";
export const DEFAULT_SSH_DEPLOY_USER = "ubuntu";

export const PRIVATE_DIR_MODE = 0o700;
export const PRIVATE_FILE_MODE = 0o600;

/**
 * GitHub Labels, prefixes, bot suffixes, and standard palette colors
 */
export const DEFAULT_AI_LABEL = "AI";

export const LABEL_PREFIX_STATUS = "status:" as const;
export const LABEL_PREFIX_IMPACT = "impact:" as const;
export const LABEL_PREFIX_SEVERITY = "severity:" as const;
export const LABEL_PREFIX_AUTO_RELEASE = "auto-release:" as const;

export const LABEL_STATUS_PROJECT = `${LABEL_PREFIX_STATUS}project`;
export const LABEL_STATUS_BACKLOG = `${LABEL_PREFIX_STATUS}backlog`;
export const LABEL_STATUS_READY = `${LABEL_PREFIX_STATUS}ready`;
export const LABEL_STATUS_INPROGRESS = `${LABEL_PREFIX_STATUS}inprogress`;
export const LABEL_STATUS_INREVIEW = `${LABEL_PREFIX_STATUS}inreview`;
export const LABEL_STATUS_RELEASE = `${LABEL_PREFIX_STATUS}release`;
export const LABEL_STATUS_WAIT = `${LABEL_PREFIX_STATUS}wait`;
export const LABEL_STATUS_DONE = `${LABEL_PREFIX_STATUS}done`;

export const LABEL_IMPACT_LOW = `${LABEL_PREFIX_IMPACT}low`;
export const LABEL_IMPACT_MEDIUM = `${LABEL_PREFIX_IMPACT}medium`;
export const LABEL_IMPACT_HIGH = `${LABEL_PREFIX_IMPACT}high`;

export const LABEL_SEVERITY_LOW = `${LABEL_PREFIX_SEVERITY}low`;
export const LABEL_SEVERITY_MEDIUM = `${LABEL_PREFIX_SEVERITY}medium`;
export const LABEL_SEVERITY_HIGH = `${LABEL_PREFIX_SEVERITY}high`;

export const LABEL_AUTO_RELEASE_ELIGIBLE = `${LABEL_PREFIX_AUTO_RELEASE}eligible`;
export const LABEL_AUTO_RELEASE_BLOCKED = `${LABEL_PREFIX_AUTO_RELEASE}blocked`;
export const LABEL_AI_DISCOVERED = "ai-discovered";
export const LABEL_HUMAN_DECISION_REQUIRED = "human-decision-required";

export const DEFAULT_FALLBACK_LABEL_COLOR = "ededed";

export const LABEL_COLORS: Readonly<Record<string, string>> = {
  [DEFAULT_AI_LABEL]: "7057ff",
  [LABEL_STATUS_PROJECT]: "fb8500",
  [LABEL_STATUS_BACKLOG]: "cfd3d7",
  [LABEL_STATUS_READY]: "0969da",
  [LABEL_STATUS_INPROGRESS]: "1a7f37",
  [LABEL_STATUS_INREVIEW]: "fbca04",
  [LABEL_STATUS_RELEASE]: "8250df",
  [LABEL_STATUS_WAIT]: "cf222e",
  [LABEL_STATUS_DONE]: "f778ba",
  [LABEL_IMPACT_LOW]: "c2e0c6",
  [LABEL_IMPACT_MEDIUM]: "fef2c0",
  [LABEL_IMPACT_HIGH]: "f9d0c4",
  [LABEL_SEVERITY_LOW]: "bfdadc",
  [LABEL_SEVERITY_MEDIUM]: "f9c513",
  [LABEL_SEVERITY_HIGH]: "d93f0b",
  [LABEL_AUTO_RELEASE_ELIGIBLE]: "0e8a16",
  [LABEL_AUTO_RELEASE_BLOCKED]: "d93f0b",
  [LABEL_AI_DISCOVERED]: "0052cc",
  [LABEL_HUMAN_DECISION_REQUIRED]: "b60205",
};

/**
 * Label descriptions (kept character-for-character in sync with
 * templates/caller-repo/.github/scripts/setup-labels.sh).
 */
export const LABEL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  [DEFAULT_AI_LABEL]: "Eligible for autonomous AI implementation",
  [LABEL_STATUS_PROJECT]:
    "Kanban Status: Project (Orange - parent project umbrella)",
  [LABEL_STATUS_BACKLOG]: "Kanban Status: Backlog (Gray)",
  [LABEL_STATUS_READY]: "Kanban Status: Ready (Blue - triggers AI Implementer)",
  [LABEL_STATUS_INPROGRESS]: "Kanban Status: InProgress (Green)",
  [LABEL_STATUS_INREVIEW]: "Kanban Status: InReview (Yellow)",
  [LABEL_STATUS_RELEASE]:
    "Kanban Status: Release (Purple - task completion status)",
  [LABEL_STATUS_WAIT]: "Kanban Status: Wait (Red - requires human decision)",
  [LABEL_STATUS_DONE]: "Kanban Status: Done (Pink - Project completion status)",
  [LABEL_IMPACT_LOW]: "System Impact: Low",
  [LABEL_IMPACT_MEDIUM]: "System Impact: Medium",
  [LABEL_IMPACT_HIGH]: "System Impact: High",
  [LABEL_SEVERITY_LOW]: "Business/Functional Severity: Low",
  [LABEL_SEVERITY_MEDIUM]: "Business/Functional Severity: Medium",
  [LABEL_SEVERITY_HIGH]: "Business/Functional Severity: High",
  [LABEL_AUTO_RELEASE_ELIGIBLE]:
    "Eligible for auto-merge & Release upon human approval",
  [LABEL_AUTO_RELEASE_BLOCKED]:
    "Escalated to Wait; requires human release decision",
  [LABEL_AI_DISCOVERED]: "Autonomously discovered improvement issue by AI loop",
  [LABEL_HUMAN_DECISION_REQUIRED]:
    "Requires human review or decision (paired with status:wait)",
};

export const BOT_LOGIN_SUFFIX = "[bot]";
export const GITHUB_BOT_USER_TYPE = "bot";
export const DEFAULT_BOT_FALLBACK_NAME = "ai-loop-bot";
export const GITHUB_NOREPLY_EMAIL_DOMAIN = "users.noreply.github.com";

/**
 * Issue & PR Markdown structural markers
 */
export const SPEC_GENERATED_MARKER = "<!-- ai-spec-generated -->";
export const PROJECT_DECOMPOSED_MARKER = "<!-- ai-project-decomposed -->";
export const PR_SECTION_START_MARKER = "<!-- ai-pr-link-start -->";
export const PR_SECTION_END_MARKER = "<!-- ai-pr-link-end -->";
export const REVISION_SUMMARY_COMMENT_MARKER = "<!-- ai-loop:revision-summary -->";
/** Trailing marker of the "統合 PR: ..." line in a parent Project Issue body (replaced idempotently). */
export const PROJECT_INTEGRATION_PR_LINE_MARKER =
  "<!-- ai-loop:project-integration-pr -->";

/**
 * GitHub event actions & PR / Review states
 */
export const ISSUE_EVENT_OPENED = "opened";
export const ISSUE_EVENT_LABELED = "labeled";
export const ISSUE_EVENT_CLOSED = "closed";
export const PR_STATE_OPEN = "open";
export const REVIEW_STATE_CHANGES_REQUESTED = "CHANGES_REQUESTED";

export const PR_MERGEABLE_STATE_DIRTY = "dirty";
export const PR_MERGEABLE_STATE_BEHIND = "behind";
export const PR_MERGEABLE_STATE_UNKNOWN = "unknown";
export const MERGEABLE_POLL_MAX_ATTEMPTS = 4;
export const MERGEABLE_POLL_INTERVAL_MS = 2_000;
export const POST_REBASE_PUSH_SETTLE_MS = 3_000;

/**
 * GitHub REST / GraphQL endpoints, headers, pagination, and retry defaults
 */
export const GITHUB_WEB_BASE_URL = "https://github.com";
export const GITHUB_API_BASE_URL = "https://api.github.com";
export const GITHUB_GRAPHQL_URL = `${GITHUB_API_BASE_URL}/graphql`;
export const GITHUB_API_VERSION = "2022-11-28";
export const GITHUB_ACCEPT_HEADER = "application/vnd.github+json";
export const GITHUB_USER_AGENT = "ai-loop-workflows-engine";

export const HTTP_STATUS_NO_CONTENT = 204;
export const HTTP_STATUS_FORBIDDEN = 403;
export const HTTP_STATUS_NOT_FOUND = 404;
export const HTTP_STATUS_UNPROCESSABLE_ENTITY = 422;
export const RETRYABLE_HTTP_STATUS_CODES = [
  408, 429, 500, 502, 503, 504,
] as const;

export const DEFAULT_GITHUB_MAX_RETRIES = 3;
export const DEFAULT_GITHUB_RETRY_BASE_DELAY_MS = 1_000;
export const DEFAULT_GITHUB_RETRY_MAX_DELAY_MS = 15_000;
export const MS_PER_SECOND = 1_000;
export const MAX_GRAPHQL_ERROR_PREVIEW_CHARS = 500;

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

export const DEFAULT_KANBAN_RECONCILE_MODE = "board-wins" as const;
export const RECONCILE_IN_FLIGHT_GRACE_MS = 45_000;

/**
 * Anthropic OIDC & Claude Code CLI execution constants
 */
export const DEFAULT_ANTHROPIC_OIDC_AUDIENCE = "https://api.anthropic.com";
export const OIDC_TOKEN_REFRESH_INTERVAL_MS = 4 * 60 * MS_PER_SECOND;
export const OIDC_ACCEPT_HEADER = "application/json; api-version=2.0";
export const OIDC_CONFIG_FINGERPRINT_HEX_LENGTH = 16;
export const OIDC_PROFILE_SCHEMA_VERSION = "1.0";
export const OIDC_PROFILE_AUTH_TYPE = "oidc_federation";
export const DEFAULT_ANTHROPIC_PROFILE_NAME = "default";

export const COREPACK_NPM_PACKAGE = "corepack@latest";
export const CLAUDE_CLI_NPM_PACKAGE = "@anthropic-ai/claude-code";
/** actions/cache で保存する Claude Code CLI のインストール先 prefix を指定する環境変数 */
export const CLAUDE_CLI_PREFIX_ENV = "AI_LOOP_CLAUDE_CLI_PREFIX";

/**
 * actions/setup-node の `cache` 入力に対応するロックファイル（優先順）
 */
export const PACKAGE_MANAGER_LOCKFILES = [
  { manager: "pnpm", lockfile: "pnpm-lock.yaml" },
  { manager: "yarn", lockfile: "yarn.lock" },
  { manager: "npm", lockfile: "package-lock.json" },
] as const;

export const CLAUDE_TOOLS_READONLY = "Read,Glob,Grep";
export const CLAUDE_TOOLS_JUDGE = "Read,Grep";
export const CLAUDE_TOOLS_AGENT_WRITE =
  "Read,Write,Edit,MultiEdit,Glob,Grep,Bash";

export const CLAUDE_MAX_TURNS = {
  DEFAULT_JSON: 12,
  SPEC_WRITER: 15,
  PROJECT_DECOMPOSER: 20,
  IMPLEMENTER: 25,
  PR_REVISER: 25,
  CONFLICT_RESOLVER: 15,
  ACCEPTANCE_CHECKER: 6,
  REVISION_SUMMARIZER: 6,
  REVIEW_JUDGE: 8,
  ISSUE_DISCOVERER: 12,
} as const;

export const MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS = 300;

/**
 * Prompt context truncation, shell buffer sizes, and default guardrail thresholds
 */
export const MAX_PROMPT_DIFF_CHARS = 35_000;
export const MAX_INLINE_DIFF_HUNK_CHARS = 800;
export const MAX_ISSUE_COMMENTS_CONTEXT_CHARS = 12_000;
export const MAX_SINGLE_ISSUE_COMMENT_CHARS = 4_000;
export const MAX_REVISION_SUMMARY_CHARS = 12_000;
export const SHELL_CAPTURE_MAX_BUFFER_BYTES = 25 * 1024 * 1024;

export const AUTOMATED_SYSTEM_COMMENT_PREFIXES: readonly string[] = [
  "⏸️ **",
  "⚠️ **",
  "❌ **",
  "✅ **AI Review Gate",
  "🛑 **AI Review Gate",
  "🔄 **PR #",
  "🚀 **Release",
  "🗂️ **Project",
  "🎉 **Project",
  "🔀 **",
];

export const DEFAULT_NODE_VERSION = "24";
export const DEFAULT_OUTPUT_LANGUAGE = "Japanese";
export const DEFAULT_PACKAGE_MANAGER = "pnpm@10.11.0";
export const DEFAULT_MAX_CHANGED_FILES = 12;
export const DEFAULT_MAX_CHANGED_LINES = 400;
export const DEFAULT_MAX_REVIEW_ITERATIONS = 3;
export const DEFAULT_AUTO_REBASE_ON_CONFLICT = true;
export const DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES = 2;

export const DEFAULT_PROTECTED_GLOBS: readonly string[] = [
  ".github/**",
  "**/Dockerfile",
  "package.json",
  "pnpm-lock.yaml",
  "package-lock.json",
];
