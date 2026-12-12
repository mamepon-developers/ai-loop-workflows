import type {
  AiLoopConfigDto,
  ClientIssueCommentDto,
  IssueContextDto,
  PullRequestContextDto,
  ReviewGateVerdictDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export type EvaluateGateContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly linkedIssueComments?: readonly ClientIssueCommentDto[];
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
