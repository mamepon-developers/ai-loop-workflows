import { existsSync, readFileSync } from "node:fs";
import type { AiLoopConfig, PartialAiLoopConfig } from "../types/domain.ts";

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
    guardrails: {
      ...DEFAULT_CONFIG.guardrails,
      ...(raw.guardrails ?? {}),
    },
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
