import type {
  AiLoopConfigDto,
  BranchPatternsDto,
  GuardrailsConfigDto,
  PullRequestTemplatesDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type { DisplayLocale } from "../../../core/entities/vo/index.ts";

export interface IConfigLogic {
  parseConfigJson(
    text: string,
    sourcePath: string,
  ): Readonly<Record<string, unknown>>;
  normalizeConfig(raw?: Readonly<Record<string, unknown>>): AiLoopConfigDto;
  normalizeGuardrails(
    raw?: Readonly<Record<string, unknown>>,
  ): GuardrailsConfigDto;
  normalizeRiskMatrix(raw?: Readonly<Record<string, unknown>>): RiskMatrixDto;
  normalizeMaxReviewIterations(raw: unknown): number;
  normalizeOutputLanguage(raw: unknown): string;
  normalizeLocale(explicit: unknown, language?: string): SupportedLocale;
  resolveDisplayLocale(language?: unknown): DisplayLocale;
  normalizeBranches(raw?: Readonly<Record<string, unknown>>): BranchPatternsDto;
  normalizeTemplatePath(raw: unknown): string;
  normalizePullRequest(
    raw?: Readonly<Record<string, unknown>>,
    locale?: SupportedLocale,
  ): PullRequestTemplatesDto;
}
