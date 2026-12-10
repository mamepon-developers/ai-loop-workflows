import type { ClaudeRoleKey } from "../constants/index.ts";
import type {
  DisplayLocaleValue,
  KanbanStatusValue,
  LabelName,
  RiskLevelValue,
} from "../vo/index.ts";

export type { ClaudeRoleKey };

export type RiskMatrixDto = Readonly<
  Record<RiskLevelValue, Readonly<Record<RiskLevelValue, boolean>>>
>;

export interface BoardConfigDto {
  readonly owner: string;
  readonly projectNumber: number | null;
  readonly fields: {
    readonly status: string;
    readonly impact: string;
    readonly severity: string;
  };
  readonly statuses: Readonly<Record<KanbanStatusValue, string>>;
}

export type RepoCommandsDto = Readonly<
  Record<
    "install" | "lint" | "typecheck" | "build" | "test" | "smokeTest",
    string
  >
>;

export interface GuardrailsConfigDto {
  readonly riskMatrix: RiskMatrixDto;
  readonly gate1: {
    readonly enabled: boolean;
    readonly riskMatrix: RiskMatrixDto;
    readonly requireRiskLabels: boolean;
    readonly maxChangedFiles: number | null;
    readonly maxChangedLines: number | null;
  };
  readonly gate2: {
    readonly enabled: boolean;
    readonly riskMatrix: RiskMatrixDto;
    readonly checkRiskMatrix: boolean;
    readonly checkSpecAlignment: boolean;
    readonly maxChangedFiles: number | null;
    readonly maxChangedLines: number | null;
  };
  readonly gate3: {
    readonly enabled: boolean;
    readonly riskMatrix: RiskMatrixDto;
    readonly maxChangedFiles: number | null;
    readonly maxChangedLines: number | null;
  };
  readonly maxChangedFiles: number | null;
  readonly maxChangedLines: number | null;
  readonly maxReviewIterations: number;
  readonly autoRebaseOnConflict: boolean;
  readonly protectedGlobs: readonly string[];
  readonly forbidTestDeletion: boolean;
}

type OidcConfigKey =
  | "federationRuleId"
  | "organizationId"
  | "serviceAccountId"
  | "workspaceId"
  | "audience";
export type AnthropicModelsConfigDto = Readonly<Record<ClaudeRoleKey, string>>;
export type AnthropicEffortsConfigDto = Readonly<Record<ClaudeRoleKey, string>>;
/** ロール別の --max-budget-usd 上限（USD）。null は上限なし。 */
export type AnthropicMaxBudgetUsdConfigDto = Readonly<
  Record<ClaudeRoleKey, number | null>
>;
export interface AnthropicConfigDto {
  readonly oidc: Readonly<Record<OidcConfigKey, string>>;
  readonly models: AnthropicModelsConfigDto;
  readonly efforts: AnthropicEffortsConfigDto;
  readonly maxBudgetUsd: AnthropicMaxBudgetUsdConfigDto;
}

export interface LoopConfigDto {
  readonly enabled: boolean;
  readonly maxOpenAiBacklogIssues: number;
  /** push（通常デプロイ）ごとに探索するか。`false` 時は `discoverOnly` 実行時のみ探索（既定 `true`）。 */
  readonly discoverOnPush?: boolean;
  readonly focusAreas: readonly string[];
}

/** Branch name patterns containing the `{{ISSUE_NUMBER}}` placeholder. */
export type BranchPatternsDto = Readonly<
  Record<"projectBase" | "issue" | "childIssue", string>
>;

export type PullRequestTemplateDto = Readonly<
  Record<"titleTemplate" | "bodyTemplatePath", string>
>;

export interface PullRequestTemplatesDto {
  readonly issue: PullRequestTemplateDto;
  readonly projectIntegration: PullRequestTemplateDto;
}

/** Fully-resolved `toheros.json` passed between layers. */
export interface AiLoopConfigDto {
  readonly aiLabel: LabelName;
  readonly language: string;
  /** 外部チケットキー接頭辞（例: `PROJ`）。空文字は従来の `#123` 形式。 */
  readonly issueKeyPrefix: string;
  readonly locale: DisplayLocaleValue;
  readonly anthropic: AnthropicConfigDto;
  readonly board: BoardConfigDto;
  readonly nodeVersion: string;
  readonly packageManager: string;
  readonly commands: RepoCommandsDto;
  readonly guardrails: GuardrailsConfigDto;
  readonly reviewers: readonly string[];
  readonly loop: LoopConfigDto;
  readonly branches: BranchPatternsDto;
  readonly pullRequest: PullRequestTemplatesDto;
}
