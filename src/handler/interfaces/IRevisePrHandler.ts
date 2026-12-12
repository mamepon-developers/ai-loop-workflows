import type {
  PatchArtifactDto,
  RevisePrApplyResultDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
  RevisePrResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";

export interface IRevisePrHandler {
  /** 判定・ラベル更新・PR ブランチ checkout・ヘッド SHA 記録。Claude 呼び出しや push はしない。 */
  prepare(
    context: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrPrepareDto>>;
  /** Claude による修正とパッチ生成のみ。commit / push / 外部書き込みは行わない。 */
  think(
    context: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>>;
  /** パッチ検証・commit・push（expectedRemote 不一致なら拒否し Wait 通知）・要約投稿。 */
  apply(
    context: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
    patch: PatchArtifactDto,
  ): Promise<LogicResult<RevisePrApplyResultDto>>;
  failThink?(
    context: RevisePrContextDto,
    reason: TextVo | string,
  ): Promise<LogicResult<RevisePrResultDto>>;
  handle(context: RevisePrContextDto): Promise<LogicResult<RevisePrResultDto>>;
}
