import type { LoopConfigDto, ReleasePromotionDecisionDto } from "../../../core/entities/dto/index.ts";
import type { BranchName, IssueNumber, LabelName } from "../../../core/entities/vo/index.ts";
export type PullRequestReviewInputDto = { readonly id: number; readonly state?: string | null; readonly body?: string | null; readonly user?: { readonly login?: string | null; readonly type?: string | null } };
export type PullRequestInlineCommentInputDto = { readonly id: number; readonly pull_request_review_id?: number | null; readonly path: string; readonly line?: number | null; readonly original_line?: number | null; readonly diff_hunk?: string | null; readonly body: string; readonly user?: { readonly login?: string | null; readonly type?: string | null } };
export type ReviewRevisionDecisionDto = { readonly shouldRevise: boolean; readonly escalateToWait: boolean; readonly iteration: number; readonly maxIterations: number; readonly feedbackMarkdown: string; readonly reason: string };
export type MergeConflictActionDto = { readonly action: "merge_direct" | "rebase_and_merge" | "escalate_wait"; readonly reason: string };
export type DiscoveryQuotaDecisionDto = { readonly shouldDiscover: boolean; readonly reason: string };
export interface IPrMergeLogic {
  extractLinkedIssueNumber(text?: string | null): IssueNumber | null;
  formatReviewFeedback(input: { readonly reviews?: readonly PullRequestReviewInputDto[]; readonly inlineComments?: readonly PullRequestInlineCommentInputDto[]; readonly targetReviewId?: number | null }): string;
  evaluateReviewRevision(input: { readonly prState: string; readonly prLabels: readonly (LabelName | string)[]; readonly linkedIssueLabels?: readonly (LabelName | string)[]; readonly reviews?: readonly PullRequestReviewInputDto[]; readonly inlineComments?: readonly PullRequestInlineCommentInputDto[]; readonly targetReviewId?: number | null; readonly maxReviewIterations?: number; readonly aiLabel?: LabelName | string }): ReviewRevisionDecisionDto;
  evaluateReleasePromotion(input: { readonly issueNumber: IssueNumber; readonly prState: string; readonly prLabels: readonly (LabelName | string)[]; readonly linkedIssueLabels?: readonly (LabelName | string)[]; readonly aiLabel?: LabelName | string }): ReleasePromotionDecisionDto;
  evaluateMergeConflictAction(input: { readonly mergeable?: boolean | null; readonly mergeableState?: string | null; readonly autoRebaseOnConflict?: boolean }): MergeConflictActionDto;
  canAttemptAiConflictResolution(input: { readonly conflictedFiles: readonly string[]; readonly protectedGlobs?: readonly string[]; readonly hasAnthropicAuth: boolean }): { readonly allowed: boolean; readonly reason: string };
  hasUnresolvedConflictMarkers(content: string): boolean;
  shouldExplicitlyCloseLinkedIssueAfterMerge(input: { readonly baseBranch: BranchName | string; readonly defaultBranch: BranchName | string }): boolean;
  evaluateDiscoveryQuota(input: { readonly loopConfig?: Partial<LoopConfigDto>; readonly openAiBacklogCount?: number }): DiscoveryQuotaDecisionDto;
}
