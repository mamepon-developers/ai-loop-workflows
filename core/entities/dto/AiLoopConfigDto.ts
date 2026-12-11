import type { ClaudeRoleKey } from "../constants/index.ts";
import type {
  AnthropicConfigVo,
  AnthropicEffortsVo,
  AnthropicMaxBudgetUsdVo,
  AnthropicModelsVo,
  BoardFieldsVo,
  BranchPatternsVo,
  BranchPatternVo,
  CountVo,
  DisplayLocale,
  FlagVo,
  LabelName,
  PullRequestTemplatesVo,
  PullRequestTemplateVo,
  RepoCommandsVo,
  RiskLevelValue,
  StatusOptionMapVo,
  TemplatePathVo,
  TextVo,
  TitleVo,
} from "../vo/index.ts";

export type { ClaudeRoleKey };

export type RiskMatrixDto = Readonly<
  Record<RiskLevelValue, Readonly<Record<RiskLevelValue, boolean>>>
>;

/** Board 設定 DTO。`projectNumber` が `null` のときは自動検出。 */
export interface BoardConfigDto {
  readonly owner: TextVo;
  readonly projectNumber: CountVo | null;
  readonly fields: BoardFieldsVo;
  readonly statuses: StatusOptionMapVo;
}

/** リポジトリコマンド設定 DTO。各コマンドは {@link TextVo}（空文字は未設定）。 */
export interface RepoCommandsDto {
  readonly install: TextVo;
  readonly lint: TextVo;
  readonly typecheck: TextVo;
  readonly build: TextVo;
  readonly test: TextVo;
  readonly smokeTest: TextVo;
}

export interface GuardrailsConfigDto {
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

export type AnthropicModelsConfigDto = AnthropicModelsVo;
export type AnthropicEffortsConfigDto = AnthropicEffortsVo;
/** ロール別の --max-budget-usd 上限（USD）。null は上限なし。 */
export type AnthropicMaxBudgetUsdConfigDto = AnthropicMaxBudgetUsdVo;

export interface LoopConfigDto {
  readonly enabled: FlagVo;
  readonly maxOpenAiBacklogIssues: CountVo;
  /** push（通常デプロイ）ごとに探索するか。`false` 時は `discoverOnly` 実行時のみ探索（既定 `true`）。 */
  readonly discoverOnPush?: FlagVo;
  readonly focusAreas: readonly TextVo[];
}

/** Branch name patterns containing the `{{ISSUE_NUMBER}}` placeholder. */
export interface BranchPatternsDto {
  readonly projectBase: BranchPatternVo;
  readonly issue: BranchPatternVo;
  readonly childIssue: BranchPatternVo;
}

export interface PullRequestTemplateDto {
  readonly titleTemplate: TitleVo;
  readonly bodyTemplatePath: TemplatePathVo;
}

export interface PullRequestTemplatesDto {
  readonly issue: PullRequestTemplateVo;
  readonly projectIntegration: PullRequestTemplateVo;
}

/** Fully-resolved `toheros.json` passed between layers. */
export interface AiLoopConfigDto {
  readonly aiLabel: LabelName;
  readonly language: TitleVo;
  /** 外部チケットキー接頭辞（例: `PROJ`）。空文字は従来の `#123` 形式。 */
  readonly issueKeyPrefix: TextVo;
  readonly locale: DisplayLocale;
  readonly anthropic: AnthropicConfigVo;
  readonly board: BoardConfigDto;
  readonly nodeVersion: TitleVo;
  readonly packageManager: TextVo;
  readonly commands: RepoCommandsVo;
  readonly guardrails: GuardrailsConfigDto;
  readonly reviewers: readonly TextVo[];
  readonly loop: LoopConfigDto;
  readonly branches: BranchPatternsVo;
  readonly pullRequest: PullRequestTemplatesVo;
}
