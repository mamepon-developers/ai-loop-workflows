import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  ClientItemStateDto,
  IssueContextDto,
  MergeEligibleOptionsDto,
  PatchArtifactDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
  PromoteReleaseStageContextDto,
  PullRequestContextDto,
  ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  GitAuthorVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
export type PromoteReleaseContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly prState: ClientItemStateDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly config: AiLoopConfigDto;
  readonly defaultBranch: BranchName;
  readonly mergeable?: boolean | null;
  readonly mergeableState?: string | null;
  readonly hasAnthropicAuth?: boolean;
  readonly commitAuthor?: GitAuthorVo;
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  readonly loadParentAdvanceContext?: () => Promise<AdvanceParentProjectContextDto | null>;
  readonly readWorkspaceFile?: (filePath: string) => string;
  readonly runUrl?: string;
  readonly cwd?: string;
  readonly artifactDir?: string;
  readonly thinkResult?: ThinkResultDto | null;
};
export interface IPromoteReleaseHandler {
  /** 昇格判定・直接マージ・rebase 試行と競合判定。競合時は作業ツリーを競合状態のまま残す。 */
  prepare(
    context: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>>;
  /** 競合解消のみ（Claude）。push / rebase 完了 / GitHub 書き込みは行わない。競合なしなら null。 */
  think(
    context: PromoteReleaseContextDto | PromoteReleaseStageContextDto,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>>;
  /** 検証後に rebase / commit / push / merge。検証 fail 時は merge・push しない。 */
  apply(
    context: PromoteReleaseContextDto | PromoteReleaseStageContextDto,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  failThink?(
    context: PromoteReleaseContextDto | PromoteReleaseStageContextDto,
    prepared: PromoteReleasePrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  handle(
    context: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  /** 昇格可否の判定を済ませた PR を、競合処理を含めてマージし Release へ進める。 */
  mergeEligible(
    context: PromoteReleaseContextDto,
    options?: MergeEligibleOptionsDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
}
