import type {
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
} from "../../../core/entities/dto/index.ts";
import type {
  LabelName,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
export interface IKanbanPresenter {
  ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options?: { readonly target?: "issue" | "pull_request" },
  ): Promise<void>;
  /** 排他ラベル（status/impact/severity）の REST 付与と古い同種ラベル削除のみを行う（Projects v2 GraphQL は呼ばない）。 */
  syncIssueLabels(request: KanbanLabelSyncRequestDto): Promise<void>;
  syncIssueKanban(
    request: KanbanSyncRequestDto,
  ): Promise<{ readonly projectItemId: string | null }>;
}
