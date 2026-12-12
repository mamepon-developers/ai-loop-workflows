import type { AiLoopConfigDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { CommitSha } from "../../../core/entities/vo/index.ts";

export interface TranslateReadmeContextDto {
  readonly config: AiLoopConfigDto;
  /** README.md の変更前コミット SHA（push イベントの before） */
  readonly beforeSha: CommitSha;
  /** README.md の変更後コミット SHA（push イベントの sha） */
  readonly headSha: CommitSha;
  readonly readmePath: string;
  readonly englishReadmePath: string;
}

export interface TranslateReadmeResultDto {
  readonly outcome: "translated" | "unchanged";
  readonly fullTranslation: boolean;
}

export interface ITranslateReadmeHandler {
  handle(
    ctx: TranslateReadmeContextDto,
  ): Promise<LogicResult<TranslateReadmeResultDto>>;
}
