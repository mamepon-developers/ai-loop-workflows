import type {
  AiLoopConfigDto,
  IssueContextDto,
  PullRequestContextDto,
  ReviewGateVerdictDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { IssueCommentInputDto } from "../../logic/interfaces/IKanbanLogic.ts";

export type EvaluateGateContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly linkedIssueComments?: readonly IssueCommentInputDto[];
  readonly config: AiLoopConfigDto;
  readonly numstatOutput?: string;
  readonly rawDiffOutput?: string;
  readonly cwd?: string;
};
export type EvaluateGateResultDto = {
  readonly outcome:
    | "skipped"
    | "ci_failed"
    | "gate2_disabled_eligible"
    | "evaluated";
  readonly verdict: ReviewGateVerdictDto | null;
};
export interface IEvaluateGateHandler {
  handle(
    context: EvaluateGateContextDto,
  ): Promise<LogicResult<EvaluateGateResultDto>>;
}
