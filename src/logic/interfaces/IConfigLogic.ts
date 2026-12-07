import type {
  AiLoopConfigDto,
  BranchPatternsDto,
  GuardrailsConfigDto,
  KanbanReconcileModeDto,
  PullRequestTemplatesDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";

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
  normalizeReconcileMode(raw: unknown): KanbanReconcileModeDto;
  normalizeOutputLanguage(raw: unknown): string;
  normalizeBranches(raw?: Readonly<Record<string, unknown>>): BranchPatternsDto;
  normalizeTemplatePath(raw: unknown): string;
  normalizePullRequest(
    raw?: Readonly<Record<string, unknown>>,
  ): PullRequestTemplatesDto;
}
