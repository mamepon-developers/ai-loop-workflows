import { existsSync, readFileSync } from "node:fs";
import type {
  AiLoopConfig,
  GuardrailsConfig,
  KanbanReconcileMode,
  PartialAiLoopConfig,
  PartialGuardrailsConfig,
  PartialRiskMatrixConfig,
  RiskMatrixConfig,
} from "../types/domain.ts";
import {
  DEFAULT_AI_LABEL,
  DEFAULT_ANTHROPIC_OIDC_AUDIENCE,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_CONFIG_PATH,
  DEFAULT_KANBAN_RECONCILE_MODE,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  DEFAULT_NODE_VERSION,
  DEFAULT_OUTPUT_LANGUAGE,
  DEFAULT_PACKAGE_MANAGER,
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
    },
    gate2: {
      enabled: true,
      checkRiskMatrix: true,
      checkSpecAlignment: true,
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

export function normalizeGuardrailsConfig(
  raw?: PartialGuardrailsConfig,
): GuardrailsConfig {
  return {
    ...DEFAULT_CONFIG.guardrails,
    ...(raw ?? {}),
    riskMatrix: normalizeRiskMatrix(raw?.riskMatrix),
    gate1: {
      ...DEFAULT_CONFIG.guardrails.gate1,
      ...(raw?.gate1 ?? {}),
    },
    gate2: {
      ...DEFAULT_CONFIG.guardrails.gate2,
      ...(raw?.gate2 ?? {}),
    },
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
