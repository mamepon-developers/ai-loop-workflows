import type {
  AiLoopConfigDto,
  IssueContextDto,
  PullRequestContextDto,
  ReviewGateVerdictDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type { IssueCommentInputDto } from "../../logic/interfaces/IKanbanLogic.ts";

export type EvaluateGateContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly linkedIssueComments?: readonly IssueCommentInputDto[];
  readonly config: AiLoopConfigDto;
  readonly numstatOutput?: string;
  readonly rawDiffOutput?: string;
  readonly cwd?: string;
  /** デフォルトブランチ（version 昇格時の tag ブランチ作成元 / base 切替可否判定）。 */
  readonly defaultBranch?: BranchName;
  readonly runUrl?: string;
};
export type EvaluateGateResultDto = {
  readonly outcome:
    | "skipped"
    | "ci_failed"
    | "gate2_disabled_eligible"
    | "evaluated";
  /** Gate 2 で version:* を昇格した場合の昇格先（昇格なしは undefined）。 */
  readonly promotedVersionBump?: VersionBumpVo;
  readonly verdict: ReviewGateVerdictDto | null;
};
export interface IEvaluateGateHandler {
  handle(
    context: EvaluateGateContextDto,
  ): Promise<LogicResult<EvaluateGateResultDto>>;
}
