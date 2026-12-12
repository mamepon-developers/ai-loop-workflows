import type { BoardConfigDto } from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
export type KanbanLabelSyncRequestDto = {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly status?: KanbanStatus | null;
  readonly impact?: RiskImpact | null;
  readonly severity?: RiskSeverity | null;
};
export type KanbanSyncRequestDto = KanbanLabelSyncRequestDto & {
  readonly board: BoardConfigDto;
  readonly projectNumberOverride?: number | null;
};
export interface IKanbanPresenter {
  ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options?: { readonly target?: "issue" | "pull_request" },
  ): Promise<void>;
  /** version:* ラベルを排他的に付与し、古い version:* ラベルを削除する（未作成なら動的作成）。 */
  syncVersionLabel(
    repository: RepositorySlug,
    itemNumber: IssueNumber | PullRequestNumber,
    bump: VersionBumpVo,
    options?: { readonly target?: "issue" | "pull_request" },
  ): Promise<void>;
  /** 排他ラベル（status/impact/severity）の REST 付与と古い同種ラベル削除のみを行う（Projects v2 GraphQL は呼ばない）。 */
  syncIssueLabels(request: KanbanLabelSyncRequestDto): Promise<void>;
  syncIssueKanban(
    request: KanbanSyncRequestDto,
  ): Promise<{ readonly projectItemId: string | null }>;
}
