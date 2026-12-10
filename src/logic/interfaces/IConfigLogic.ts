import type {
  AiLoopConfigDto,
  BranchPatternsDto,
  GuardrailsConfigDto,
  PullRequestTemplatesDto,
  RepoCommandsDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type { DisplayLocale } from "../../../core/entities/vo/index.ts";

export interface PromptRepoConfigDto {
  readonly aiLabel: string;
  readonly language: string;
  readonly commands: RepoCommandsDto;
  readonly guardrails: GuardrailsConfigDto;
  readonly loop: {
    readonly focusAreas: readonly string[];
  };
}

export interface IConfigLogic {
  parseConfigJson(
    text: string,
    sourcePath: string,
  ): Readonly<Record<string, unknown>>;
  normalizeConfig(raw?: Readonly<Record<string, unknown>>): AiLoopConfigDto;
  normalizeGuardrails(
    raw?: Readonly<Record<string, unknown>>,
  ): GuardrailsConfigDto;
  normalizeRiskMatrix(
    raw?: Readonly<Record<string, unknown>>,
    defaults?: RiskMatrixDto,
  ): RiskMatrixDto;
  normalizeMaxReviewIterations(raw: unknown): number;
  /**
   * 統合キー `language` を `{{OUTPUT_LANGUAGE}}` 用の自然言語名へ正規化する。
   * 既知のロケール（別名を含む）は英語の自然言語名（例: `zh-TW` -> `Traditional Chinese`）へ導出し、
   * それ以外の自由記述は trim した原文を保持する（空・非文字列は `Japanese`）。
   */
  normalizeOutputLanguage(raw: unknown): string;
  normalizeLocale(explicit: unknown, language?: string): SupportedLocale;
  resolveDisplayLocale(language?: unknown): DisplayLocale;
  normalizeBranches(raw?: Readonly<Record<string, unknown>>): BranchPatternsDto;
  normalizeTemplatePath(raw: unknown): string;
  normalizePullRequest(
    raw?: Readonly<Record<string, unknown>>,
    locale?: SupportedLocale,
  ): PullRequestTemplatesDto;
  buildPromptConfig(config: AiLoopConfigDto): PromptRepoConfigDto;
  buildPromptRepoConfigJson(config: AiLoopConfigDto): string;
}
