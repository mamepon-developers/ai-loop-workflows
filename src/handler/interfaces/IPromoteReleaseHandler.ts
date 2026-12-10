import type {
  AiLoopConfigDto,
  ClientItemStateDto,
  IssueContextDto,
  PullRequestContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { BranchName } from "../../../core/entities/vo/index.ts";
import type { AdvanceParentProjectContextDto } from "./IAdvanceParentProjectHandler.ts";
export type PromoteReleaseContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly prState: ClientItemStateDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly config: AiLoopConfigDto;
  readonly defaultBranch: BranchName;
  readonly mergeable?: boolean | null;
  readonly mergeableState?: string | null;
  readonly hasAnthropicAuth?: boolean;
  readonly commitAuthor?: { readonly name: string; readonly email: string };
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  readonly loadParentAdvanceContext?: () => Promise<AdvanceParentProjectContextDto | null>;
  readonly readWorkspaceFile?: (filePath: string) => string;
  readonly runUrl?: string;
  readonly cwd?: string;
};
export type PromoteReleaseResultDto = {
  readonly outcome: "skipped" | "escalated_wait" | "merged";
  readonly rebased: boolean;
  readonly explicitlyClosedIssue: boolean;
  readonly advancedParent: boolean;
};
export type MergeEligibleOptionsDto = {
  /** false の場合、rebase / AI 競合解消 / 品質ゲート（PR ヘッドのコード実行）を行わず直接マージのみ試みる。既定 true。 */
  readonly allowRebase?: boolean;
};
export interface IPromoteReleaseHandler {
  handle(
    context: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  /** 昇格可否の判定を済ませた PR を、競合処理を含めてマージし Release へ進める。 */
  mergeEligible(
    context: PromoteReleaseContextDto,
    options?: MergeEligibleOptionsDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
}
