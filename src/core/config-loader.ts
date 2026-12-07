import { existsSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import type {
  AiLoopConfig,
  BranchNamingConfig,
  GuardrailsConfig,
  KanbanReconcileMode,
  PartialAiLoopConfig,
  PartialBranchNamingConfig,
  PartialGuardrailsConfig,
  PartialPullRequestTemplateConfig,
  PartialPullRequestTemplatesConfig,
  PartialRiskMatrixConfig,
  PullRequestTemplateConfig,
  PullRequestTemplatesConfig,
  RiskMatrixConfig,
} from "../types/domain.ts";
import { normalizeBranchNamePattern } from "../policies/branch-naming-policy.ts";
import {
  DEFAULT_AI_LABEL,
  DEFAULT_ANTHROPIC_OIDC_AUDIENCE,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_CONFIG_PATH,
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
  DEFAULT_KANBAN_RECONCILE_MODE,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  DEFAULT_NODE_VERSION,
  DEFAULT_OUTPUT_LANGUAGE,
  DEFAULT_PACKAGE_MANAGER,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  DEFAULT_PROTECTED_GLOBS,
} from "./constants.ts";

export const DEFAULT_RISK_MATRIX: RiskMatrixConfig = {
  Low: { Low: true, Medium: true, High: false },
  Medium: { Low: true, Medium: false, High: false },
  High: { Low: false, Medium: false, High: false },
};

export const DEFAULT_CONFIG: AiLoopConfig = {
  aiLabel: DEFAULT_AI_LABEL,
  language: DEFAULT_OUTPUT_LANGUAGE,
  anthropic: {
    oidc: {
      federationRuleId: "",
      organizationId: "",
      serviceAccountId: "",
      workspaceId: "",
      audience: DEFAULT_ANTHROPIC_OIDC_AUDIENCE,
    },
  },
  board: {
    owner: "",
    projectNumber: null,
    reconcileMode: DEFAULT_KANBAN_RECONCILE_MODE,
    fields: {
      status: "Status",
      impact: "Impact",
      severity: "Severity",
    },
    statuses: {
      project: "Project",
      backlog: "Backlog",
      ready: "Ready",
      inprogress: "InProgress",
      inreview: "InReview",
      release: "Release",
      done: "Done",
      wait: "Wait",
    },
  },
  nodeVersion: DEFAULT_NODE_VERSION,
  packageManager: DEFAULT_PACKAGE_MANAGER,
  commands: {
    install: "pnpm install --frozen-lockfile",
    lint: "pnpm lint",
    typecheck: "pnpm typecheck",
    build: "pnpm build",
    test: "pnpm test",
    smokeTest: "",
  },
  guardrails: {
    riskMatrix: DEFAULT_RISK_MATRIX,
    gate1: {
      enabled: true,
      requireRiskLabels: true,
      maxChangedLines: DEFAULT_MAX_CHANGED_LINES,
    },
    gate2: {
      enabled: true,
      checkRiskMatrix: true,
      checkSpecAlignment: true,
      maxChangedLines: DEFAULT_MAX_CHANGED_LINES,
    },
    maxChangedFiles: DEFAULT_MAX_CHANGED_FILES,
    maxChangedLines: DEFAULT_MAX_CHANGED_LINES,
    maxReviewIterations: DEFAULT_MAX_REVIEW_ITERATIONS,
    autoRebaseOnConflict: DEFAULT_AUTO_REBASE_ON_CONFLICT,
    protectedGlobs: [...DEFAULT_PROTECTED_GLOBS],
    forbidTestDeletion: true,
  },
  reviewers: [],
  loop: {
    enabled: true,
    maxOpenAiBacklogIssues: DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
    focusAreas: [],
  },
  branches: {
    projectBase: DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
    issue: DEFAULT_ISSUE_BRANCH_PATTERN,
    childIssue: DEFAULT_ISSUE_BRANCH_PATTERN,
  },
  pullRequest: {
    issue: {
      titleTemplate: DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
      bodyTemplatePath: "",
    },
    projectIntegration: {
      titleTemplate: DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
      bodyTemplatePath: "",
    },
  },
};

export function normalizeRiskMatrix(
  raw?: PartialRiskMatrixConfig,
): RiskMatrixConfig {
  return {
    Low: {
      ...DEFAULT_RISK_MATRIX.Low,
      ...(raw?.Low ?? {}),
    },
    Medium: {
      ...DEFAULT_RISK_MATRIX.Medium,
      ...(raw?.Medium ?? {}),
    },
    High: {
      ...DEFAULT_RISK_MATRIX.High,
      ...(raw?.High ?? {}),
    },
  };
}

/** 配列や文字列などを除いたプレーンオブジェクトかどうかを判定する。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 設定ローダー共通の数値オプションのパース。数値、または整数を表す数値文字列
 * （前後の空白は無視）を受け付け、整数でなければ `undefined`（未指定扱い）を返す。
 */
function parseIntegerOption(raw: unknown): number | undefined {
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string" && raw.trim() !== "") {
    value = Number(raw.trim());
  } else {
    return undefined;
  }
  return Number.isInteger(value) ? value : undefined;
}

/**
 * Normalizes `guardrails.maxReviewIterations`. Only positive integers (or numeric
 * strings representing them) are accepted; anything else falls back to the default.
 */
export function normalizeMaxReviewIterations(raw: unknown): number {
  const value = parseIntegerOption(raw);
  return value !== undefined && value >= 1
    ? value
    : DEFAULT_MAX_REVIEW_ITERATIONS;
}

type MaxChangedLinesValue = { valid: true; value: number | null } | { valid: false };

/**
 * 変更行数上限の 1 値を検証する。0 以上の整数（数値文字列も可）または `null` のみ有効で、
 * `0` / `null` は「上限なし」として `null` に揃える。それ以外は未指定扱い。
 */
function parseMaxChangedLines(raw: unknown): MaxChangedLinesValue {
  if (raw === null) return { valid: true, value: null };
  const value = parseIntegerOption(raw);
  if (value !== undefined && value >= 0) {
    return { valid: true, value: value === 0 ? null : value };
  }
  return { valid: false };
}

/**
 * 関門①／関門② の変更行数上限を正規化する。
 * - 関門②: `gate2.maxChangedLines` → 互換 `maxChangedLines` → デフォルト(400)
 * - 関門①: `gate1.maxChangedLines` → 関門② の値
 * - 関門② に上限がある場合、関門① は常に `関門① <= 関門②` に切り詰める。
 */
export function normalizeGateMaxChangedLines(raw?: PartialGuardrailsConfig): {
  gate1: number | null;
  gate2: number | null;
} {
  const gate1Config: Record<string, unknown> = isPlainObject(raw?.gate1) ? raw.gate1 : {};
  const gate2Config: Record<string, unknown> = isPlainObject(raw?.gate2) ? raw.gate2 : {};
  const gate2Raw = parseMaxChangedLines(gate2Config.maxChangedLines);
  const legacyRaw = parseMaxChangedLines(raw?.maxChangedLines);
  const gate2 = gate2Raw.valid
    ? gate2Raw.value
    : legacyRaw.valid
      ? legacyRaw.value
      : DEFAULT_MAX_CHANGED_LINES;

  const gate1Raw = parseMaxChangedLines(gate1Config.maxChangedLines);
  let gate1 = gate1Raw.valid ? gate1Raw.value : gate2;
  if (gate2 !== null && (gate1 === null || gate1 > gate2)) {
    gate1 = gate2;
  }
  return { gate1, gate2 };
}

/**
 * 上限値（`null` / `0` は上限なし）をプロンプト埋め込み用の文字列に整形する。
 */
export function formatLimitForPrompt(limit: number | null): string {
  return limit !== null && limit > 0 ? String(limit) : "上限なし";
}

export function normalizeGuardrailsConfig(
  raw?: PartialGuardrailsConfig,
): GuardrailsConfig {
  const maxChangedLines = normalizeGateMaxChangedLines(raw);
  return {
    ...DEFAULT_CONFIG.guardrails,
    ...(raw ?? {}),
    maxReviewIterations: normalizeMaxReviewIterations(raw?.maxReviewIterations),
    riskMatrix: normalizeRiskMatrix(raw?.riskMatrix),
    gate1: {
      ...DEFAULT_CONFIG.guardrails.gate1,
      ...(isPlainObject(raw?.gate1) ? raw.gate1 : {}),
      maxChangedLines: maxChangedLines.gate1,
    },
    gate2: {
      ...DEFAULT_CONFIG.guardrails.gate2,
      ...(isPlainObject(raw?.gate2) ? raw.gate2 : {}),
      maxChangedLines: maxChangedLines.gate2,
    },
    maxChangedLines: maxChangedLines.gate2,
    protectedGlobs: Array.isArray(raw?.protectedGlobs)
      ? raw.protectedGlobs
      : DEFAULT_CONFIG.guardrails.protectedGlobs,
  };
}

const VALID_RECONCILE_MODES = new Set<KanbanReconcileMode>([
  "board-wins",
  "label-wins",
  "latest-wins",
]);

export function normalizeReconcileMode(
  raw?: string | null,
): KanbanReconcileMode {
  const clean = String(raw ?? "").trim().toLowerCase() as KanbanReconcileMode;
  return VALID_RECONCILE_MODES.has(clean)
    ? clean
    : DEFAULT_KANBAN_RECONCILE_MODE;
}

export function normalizeOutputLanguage(raw?: unknown): string {
  if (typeof raw !== "string") return DEFAULT_OUTPUT_LANGUAGE;
  return raw.trim() || DEFAULT_OUTPUT_LANGUAGE;
}

/**
 * Normalizes branch naming patterns. Invalid values fall back to the defaults;
 * `childIssue` falls back to the normalized `issue` pattern.
 */
export function normalizeBranchesConfig(
  raw?: PartialBranchNamingConfig,
): BranchNamingConfig {
  const projectBase = normalizeBranchNamePattern(
    raw?.projectBase,
    DEFAULT_CONFIG.branches.projectBase,
  );
  const issue = normalizeBranchNamePattern(
    raw?.issue,
    DEFAULT_CONFIG.branches.issue,
  );
  const childIssue = normalizeBranchNamePattern(raw?.childIssue, issue);
  return { projectBase, issue, childIssue };
}

/**
 * Normalizes a PR body template path. Returns the trimmed relative path, or an empty
 * string (= use the built-in template) when unset, non-string, absolute, or containing
 * `..` segments.
 */
export function normalizeTemplatePath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  if (isAbsolute(trimmed) || /^[\\/]/.test(trimmed) || /^[A-Za-z]:/.test(trimmed)) {
    return "";
  }
  if (trimmed.split(/[\\/]/).includes("..")) return "";
  return trimmed;
}

function normalizeTitleTemplate(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  return raw.trim() || fallback;
}

function normalizePullRequestTemplateConfig(
  raw: PartialPullRequestTemplateConfig | undefined,
  defaults: PullRequestTemplateConfig,
): PullRequestTemplateConfig {
  return {
    titleTemplate: normalizeTitleTemplate(
      raw?.titleTemplate,
      defaults.titleTemplate,
    ),
    bodyTemplatePath: normalizeTemplatePath(raw?.bodyTemplatePath),
  };
}

/** Normalizes PR title / body template settings for Issue PRs and Project integration PRs. */
export function normalizePullRequestConfig(
  raw?: PartialPullRequestTemplatesConfig,
): PullRequestTemplatesConfig {
  return {
    issue: normalizePullRequestTemplateConfig(
      raw?.issue,
      DEFAULT_CONFIG.pullRequest.issue,
    ),
    projectIntegration: normalizePullRequestTemplateConfig(
      raw?.projectIntegration,
      DEFAULT_CONFIG.pullRequest.projectIntegration,
    ),
  };
}

export function normalizeConfig(raw: PartialAiLoopConfig = {}): AiLoopConfig {
  const aiLabel = String(raw.aiLabel ?? "").trim() || DEFAULT_CONFIG.aiLabel;
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    aiLabel,
    language: normalizeOutputLanguage(raw.language),
    anthropic: {
      oidc: {
        ...DEFAULT_CONFIG.anthropic.oidc,
        ...(raw.anthropic?.oidc ?? {}),
        audience:
          String(raw.anthropic?.oidc?.audience ?? "").trim() ||
          DEFAULT_CONFIG.anthropic.oidc.audience,
      },
    },
    board: {
      ...DEFAULT_CONFIG.board,
      ...(raw.board ?? {}),
      reconcileMode: normalizeReconcileMode(raw.board?.reconcileMode),
      fields: {
        ...DEFAULT_CONFIG.board.fields,
        ...(raw.board?.fields ?? {}),
      },
      statuses: {
        ...DEFAULT_CONFIG.board.statuses,
        ...(raw.board?.statuses ?? {}),
      },
    },
    commands: {
      ...DEFAULT_CONFIG.commands,
      ...(raw.commands ?? {}),
    },
    guardrails: normalizeGuardrailsConfig(raw.guardrails),
    reviewers: Array.isArray(raw.reviewers)
      ? raw.reviewers
      : DEFAULT_CONFIG.reviewers,
    loop: {
      ...DEFAULT_CONFIG.loop,
      ...(raw.loop ?? {}),
      focusAreas: Array.isArray(raw.loop?.focusAreas)
        ? raw.loop.focusAreas
        : DEFAULT_CONFIG.loop.focusAreas,
    },
    branches: normalizeBranchesConfig(raw.branches),
    pullRequest: normalizePullRequestConfig(raw.pullRequest),
  };
}

function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function parseConfigJson(
  text: string,
  sourcePath: string,
): PartialAiLoopConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error: unknown) {
    throw new Error(
      `Failed to parse config file "${sourcePath}": ${errorReason(error)}`,
      { cause: error },
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `Invalid config file "${sourcePath}": root must be a JSON object`,
    );
  }
  return parsed as PartialAiLoopConfig;
}

export function loadRepoConfig(
  configPath: string = DEFAULT_CONFIG_PATH,
): AiLoopConfig {
  if (!configPath || !existsSync(configPath)) {
    return normalizeConfig({});
  }
  let text: string;
  try {
    text = readFileSync(configPath, "utf8");
  } catch (error: unknown) {
    throw new Error(
      `Failed to read config file "${configPath}": ${errorReason(error)}`,
      { cause: error },
    );
  }
  return normalizeConfig(parseConfigJson(text, configPath));
}
