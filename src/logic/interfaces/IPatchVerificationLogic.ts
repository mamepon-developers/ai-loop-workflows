import type {
  GuardrailsConfigDto,
  PatchArtifactDto,
  ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { CommitSha } from "../../../core/entities/vo/index.ts";

export type VerifyPatchInputDto = {
  readonly expectedBaseSha: CommitSha;
  readonly artifact: PatchArtifactDto;
  /** 信頼できない結果 JSON（パース済みの unknown） */
  readonly thinkResult: unknown;
  readonly guardrails?: Pick<
    Partial<GuardrailsConfigDto>,
    "protectedGlobs" | "maxChangedFiles" | "maxChangedLines"
  > & { readonly gate2?: Partial<GuardrailsConfigDto["gate2"]> };
};

export type PatchVerificationDto = {
  readonly changedFiles: readonly string[];
  readonly totalLinesChanged: number;
  readonly thinkResult: ThinkResultDto;
};

export interface IPatchVerificationLogic {
  /** パッチ本文から変更対象パス（rename/copy は移動元・移動先の両方）を抽出する */
  extractPaths(patch: string): readonly string[];
  /** 信頼できない成果物を検証し、違反があれば fail を返す */
  verify(input: VerifyPatchInputDto): LogicResult<PatchVerificationDto>;
}
