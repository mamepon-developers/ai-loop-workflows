import type {
  AiLoopConfigDto,
  ClientIssueCommentDto,
  ClientItemStateDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  IssueContextDto,
  PatchArtifactDto,
  PullRequestContextDto,
  ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { CommitSha } from "../../../core/entities/vo/index.ts";
import type { RevisionReplyDto } from "../../logic/interfaces/IPrMergeLogic.ts";
export type RevisePrRevisionSummaryDto = {
  readonly summary: string;
  readonly replies: readonly RevisionReplyDto[];
};
export type RevisePrContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly prState: ClientItemStateDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly linkedIssueComments?: readonly ClientIssueCommentDto[];
  readonly config: AiLoopConfigDto;
  readonly reviews: readonly ClientPullRequestReviewDto[];
  readonly inlineComments: readonly ClientReviewCommentDto[];
  readonly targetReviewId?: number | null;
  readonly commitAuthor?: { readonly name: string; readonly email: string };
  readonly runUrl?: string;
  readonly cwd?: string;
  readonly artifactDir?: string;
  readonly revisionSummary?: RevisePrRevisionSummaryDto | null;
  readonly thinkResult?: ThinkResultDto | null;
};
export type RevisePrResultDto = {
  readonly outcome: "skipped" | "escalated_wait" | "revised";
  readonly iteration: number;
};
/** prepare の結果。`contextJson` は think 入力用のレビュー指摘・PR 状態（シリアライズ可能）。 */
export type RevisePrPrepareDto = {
  readonly outcome: "skipped" | "escalated_wait" | "ready";
  readonly iteration: number;
  readonly maxIterations: number;
  readonly feedbackMarkdown: string;
  /** prepare 時点の PR ヘッド SHA（push の expectedRemote / パッチの基準）。 */
  readonly expectedRemote: CommitSha | null;
  readonly contextJson: string;
};
export type RevisePrApplyResultDto = {
  readonly outcome: "revised";
  readonly iteration: number;
  readonly commitSha: CommitSha;
};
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
    reason: string,
  ): Promise<LogicResult<RevisePrResultDto>>;
  handle(context: RevisePrContextDto): Promise<LogicResult<RevisePrResultDto>>;
}
