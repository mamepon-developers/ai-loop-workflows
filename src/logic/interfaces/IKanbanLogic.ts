import type { KanbanReconcileModeDto } from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  KanbanStatus,
  KanbanStatusValue,
  LabelName,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
export type IssueEventInputDto = {
  readonly id: number;
  readonly event: string;
  readonly created_at?: string;
  readonly label?: { readonly name: string };
};
export type IssueCommentInputDto = {
  readonly body?: string | null;
  readonly created_at?: string;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
};
export type KanbanSyncDecisionDto = {
  readonly shouldSync: boolean;
  readonly status: KanbanStatus | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
  readonly reason: string;
};
export type KanbanDriftDecisionDto = {
  readonly issueNumber: IssueNumber;
  /** Label is the single source of truth: drift is only ever resolved label -> board. */
  readonly direction: "none" | "label_to_board";
  readonly targetStatus: KanbanStatus | null;
  readonly issueStatus: KanbanStatus | null;
  readonly boardStatus: KanbanStatus | null;
  readonly reason: string;
};
export interface IKanbanLogic {
  pickLatestPrefixedValue(
    labels: readonly (LabelName | string)[],
    prefix: "status:" | "impact:" | "severity:",
    validSuffixes: ReadonlySet<string>,
    issueEvents?: readonly IssueEventInputDto[],
    triggerLabel?: string,
  ): string;
  resolveLatestStatus(
    labels: readonly (LabelName | string)[],
    issueEvents?: readonly IssueEventInputDto[],
    triggerLabel?: string,
  ): KanbanStatus | null;
  resolveStatusFromBoardOption(
    optionName: string | null | undefined,
    statuses: Readonly<Record<KanbanStatusValue, string>>,
  ): KanbanStatus | null;
  isBotLogin(login?: string | null, userType?: string | null): boolean;
  isAutomatedSystemComment(body?: string | null): boolean;
  formatHumanIssueComments(
    comments: readonly IssueCommentInputDto[],
    maxTotalChars?: number,
  ): string;
  resolveKanbanSyncIntent(input: {
    readonly eventAction: string;
    readonly triggerLabel?: string;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly IssueEventInputDto[];
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
  }): KanbanSyncDecisionDto;
  evaluateKanbanDriftItem(input: {
    readonly issueNumber: IssueNumber;
    readonly issueState: string;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly IssueEventInputDto[];
    readonly boardStatusOptionName?: string;
    /** @deprecated Ignored: board-side timestamps no longer affect the sync direction. */
    readonly boardStatusUpdatedAt?: string;
    readonly statuses: Readonly<Record<KanbanStatusValue, string>>;
    /** @deprecated Ignored: drift is always resolved label -> board. */
    readonly reconcileMode?: KanbanReconcileModeDto;
    readonly nowMs?: number;
    readonly graceMs?: number;
  }): KanbanDriftDecisionDto;
}
