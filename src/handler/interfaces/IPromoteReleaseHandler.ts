import type {
  AiLoopConfigDto,
  ClientItemStateDto,
  IssueContextDto,
  PatchArtifactDto,
  PullRequestContextDto,
  ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { BranchName, CommitSha } from "../../../core/entities/vo/index.ts";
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
  readonly artifactDir?: string;
  readonly thinkResult?: ThinkResultDto | null;
};
export type PromoteReleaseResultDto = {
  readonly outcome: "skipped" | "escalated_wait" | "merged";
  readonly rebased: boolean;
  readonly explicitlyClosedIssue: boolean;
  readonly advancedParent: boolean;
};
/** prepare の結果。`result` は prepare 内で確定した終端結果（skipped / escalated_wait / merged）。 */
export type PromoteReleasePrepareDto = {
  readonly outcome: "skipped" | "escalated_wait" | "merged" | "ready";
  readonly directMergeError: string;
  readonly rebaseClean: boolean;
  readonly conflictedFiles: readonly string[];
  /** `origin/<base>` の SHA（競合解消パッチの基準）。 */
  readonly baseSha: CommitSha | null;
  /** prepare 時点の PR ヘッド SHA（push の expectedRemote）。 */
  readonly expectedRemote: CommitSha | null;
  readonly result: PromoteReleaseResultDto | null;
  readonly contextJson: string;
};
export type MergeEligibleOptionsDto = {
  /** false の場合、rebase / AI 競合解消 / 品質ゲート（PR ヘッドのコード実行）を行わず直接マージのみ試みる。既定 true。 */
  readonly allowRebase?: boolean;
};
export interface IPromoteReleaseHandler {
  /** 昇格判定・直接マージ・rebase 試行と競合判定。競合時は作業ツリーを競合状態のまま残す。 */
  prepare(
    context: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>>;
  /** 競合解消のみ（Claude）。push / rebase 完了 / GitHub 書き込みは行わない。競合なしなら null。 */
  think(
    context: PromoteReleaseContextDto,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>>;
  /** 検証後に rebase / commit / push / merge。検証 fail 時は merge・push しない。 */
  apply(
    context: PromoteReleaseContextDto,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  failThink?(
    context: PromoteReleaseContextDto,
    prepared: PromoteReleasePrepareDto,
    reason: string,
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
