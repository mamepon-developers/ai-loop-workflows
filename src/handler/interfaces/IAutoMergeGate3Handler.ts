import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { Gate3ReasonCodeValue } from "../../../core/entities/vo/index.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleaseResultDto,
} from "./IPromoteReleaseHandler.ts";

export type AutoMergeGate3ContextDto = PromoteReleaseContextDto & {
  readonly changedFiles: number;
  readonly changedLines: number;
  readonly protectedPathChanged: boolean;
  readonly ciSucceeded: boolean;
  readonly unresolvedReviewComments: number;
  readonly isParentProjectPr: boolean;
};
export type AutoMergeGate3ResultDto = {
  /**
   * skipped: Gate 3 無効 / held: 不許可（eligible のまま人間 Approve 待ち）/
   * merged: 自動マージ完了 / escalated_wait: 許可後のマージ処理で Wait へ退避
   */
  readonly outcome: "skipped" | "held" | "merged" | "escalated_wait";
  readonly reasonCode: Gate3ReasonCodeValue;
  readonly release?: PromoteReleaseResultDto;
};
export interface IAutoMergeGate3Handler {
  handle(
    context: AutoMergeGate3ContextDto,
  ): Promise<LogicResult<AutoMergeGate3ResultDto>>;
}
