import type { BoardConfigDto } from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  KanbanStatus,
  LabelName,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
export type KanbanSyncRequestDto = {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly board: BoardConfigDto;
  readonly projectNumberOverride?: number | null;
  readonly status?: KanbanStatus | null;
  readonly impact?: RiskImpact | null;
  readonly severity?: RiskSeverity | null;
};
export interface IKanbanPresenter {
  ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
  ): Promise<void>;
  syncIssueKanban(
    request: KanbanSyncRequestDto,
  ): Promise<{ readonly projectItemId: string | null }>;
}
