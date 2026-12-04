import { existsSync, readFileSync } from "node:fs";
import type {
  AiLoopConfig,
  GuardrailsConfig,
  PartialAiLoopConfig,
  PartialGuardrailsConfig,
  PartialRiskMatrixConfig,
  RiskMatrixConfig,
} from "../types/domain.ts";

export const DEFAULT_RISK_MATRIX: RiskMatrixConfig = {
  Low: { Low: true, Medium: true, High: false },
  Medium: { Low: true, Medium: false, High: false },
  High: { Low: false, Medium: false, High: false },
};

export const DEFAULT_CONFIG: AiLoopConfig = {
  aiLabel: "AI",
  anthropic: {
    oidc: {
      federationRuleId: "",
      organizationId: "",
      serviceAccountId: "",
      workspaceId: "",
      audience: "https://api.anthropic.com",
    },
  },
  board: {
    owner: "",
    projectNumber: null,
    fields: {
      status: "Status",
      impact: "Impact",
      severity: "Severity",
    },
    statuses: {
      backlog: "Backlog",
      ready: "Ready",
      inprogress: "InProgress",
      inreview: "InReview",
      release: "Release",
      done: "Done",
      wait: "Wait",
    },
  },
  nodeVersion: "24",
  packageManager: "pnpm@10.11.0",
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
    maxChangedFiles: 12,
    maxChangedLines: 300,
    maxReviewIterations: 3,
    protectedGlobs: [
      ".github/**",
      "**/Dockerfile",
      "package.json",
      "pnpm-lock.yaml",
      "package-lock.json",
    ],
    forbidTestDeletion: true,
  },
  reviewers: [],
  loop: {
    enabled: true,
    maxOpenAiBacklogIssues: 2,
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

export function normalizeConfig(raw: PartialAiLoopConfig = {}): AiLoopConfig {
  const aiLabel = String(raw.aiLabel ?? "").trim() || DEFAULT_CONFIG.aiLabel;
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    aiLabel,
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

export function loadRepoConfig(
  configPath: string = ".github/ai-loop.config.json",
): AiLoopConfig {
  if (!configPath || !existsSync(configPath)) {
    return normalizeConfig({});
  }
  const parsed = JSON.parse(
    readFileSync(configPath, "utf8"),
  ) as PartialAiLoopConfig;
  return normalizeConfig(parsed);
}
