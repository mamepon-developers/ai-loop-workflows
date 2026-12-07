import type {
  GuardrailEvaluationDto,
  GuardrailsConfigDto,
} from "../../../core/entities/dto/index.ts";

export type DiffFileStatDto = {
  readonly filePath: string;
  readonly added: number;
  readonly deleted: number;
};
export type EvaluateDiffGuardrailsInputDto = {
  readonly numstatOutput: string;
  readonly rawDiffOutput?: string;
  readonly guardrails?: Partial<GuardrailsConfigDto>;
};

export interface IDiffGuardrailLogic {
  globToRegExp(glob: string): RegExp;
  matchesAnyGlob(filePath: string, globs: readonly string[]): readonly string[];
  parseNumstat(numstatOutput: string): readonly DiffFileStatDto[];
  detectTestDeletions(rawDiffOutput: string): readonly string[];
  evaluate(input: EvaluateDiffGuardrailsInputDto): GuardrailEvaluationDto;
}
