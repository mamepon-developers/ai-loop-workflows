import type {
  BranchPatternsDto,
  ProjectChildTaskDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  BranchPatternVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RiskMatrixPlain,
} from "../../../core/entities/vo/index.ts";
import type { IssueEventInputDto } from "./IKanbanLogic.ts";
export type RawChildTaskInputDto = {
  readonly title?: string | null;
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly ai_eligible?: boolean | null;
  readonly spec_markdown?: string | null;
  readonly depends_on?: readonly (number | string)[] | null;
};
/** 子タスク間の依存グラフ（いずれも 0 始まりのインデックス）。 */
export type ChildTaskDependencyGraphDto = {
  readonly dependencies: readonly (readonly number[])[];
  readonly criticalPath: readonly number[];
};
export type ProjectDecompositionEligibilityDto = {
  readonly eligible: boolean;
  readonly skipWithoutEscalation: boolean;
  readonly reason: string;
};
export type ImplementationBaseBranchDecisionDto = {
  readonly baseBranch: BranchName;
  readonly isProjectBranch: boolean;
  readonly reason: string;
};
export type SubIssueSummaryInputDto = {
  readonly issueNumber: IssueNumber;
  readonly labels: readonly (LabelName | string)[];
};
export type ParentProjectCompletionDecisionDto = {
  readonly shouldComplete: boolean;
  readonly reason: string;
};
export type ProjectIntegrationActionDto = {
  readonly action:
    | "skip_no_integration_branch"
    | "already_open"
    | "open_integration_pr";
  readonly reason: string;
};
export interface IProjectLogic {
  isProjectIssue(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly IssueEventInputDto[];
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
  }): boolean;
  resolveTerminalStatus(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly IssueEventInputDto[];
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
  }): KanbanStatus;
  evaluateDecompositionEligibility(input: {
    readonly issueState: ItemStateVo | string;
    readonly issueBody?: string | null;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly IssueEventInputDto[];
    readonly triggerLabel?: LabelName | string;
    readonly aiLabel?: LabelName | string;
    readonly hasParent?: boolean;
    readonly existingSubIssueCount?: number;
  }): ProjectDecompositionEligibilityDto;
  normalizeDecomposedChildTask(
    task: RawChildTaskInputDto,
    riskMatrix?: RiskMatrixDto | RiskMatrixPlain,
  ): ProjectChildTaskDto & { readonly initialStatus: KanbanStatus };
  resolveChildTaskDependencyGraph(
    tasks: readonly RawChildTaskInputDto[],
  ): ChildTaskDependencyGraphDto;
  buildProjectBaseBranch(
    parentIssueNumber: IssueNumber,
    pattern?: BranchPatternVo | string,
  ): BranchName;
  buildIssueWorkingBranch(input: {
    readonly issueNumber: IssueNumber;
    readonly hasParentProject: boolean;
    readonly branches?:
      | Partial<BranchPatternsDto>
      | Partial<
          Record<
            "projectBase" | "issue" | "childIssue",
            BranchPatternVo | string
          >
        >;
  }): BranchName;
  resolveImplementationBaseBranch(input: {
    readonly defaultBranch: BranchName;
    readonly parentIssueNumber?: IssueNumber | null;
    readonly parentLabels?: readonly (LabelName | string)[];
    readonly parentEvents?: readonly IssueEventInputDto[];
    readonly projectBranchExists?: boolean;
    readonly projectBranchPattern?: BranchPatternVo | string;
  }): ImplementationBaseBranchDecisionDto;
  evaluateParentProjectCompletion(input: {
    readonly parentState: ItemStateVo | string;
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly IssueEventInputDto[];
    readonly subIssues: readonly SubIssueSummaryInputDto[];
  }): ParentProjectCompletionDecisionDto;
  evaluateProjectIntegrationAction(input: {
    readonly projectBranchExists: boolean;
    readonly existingIntegrationPrNumber?: PullRequestNumber | null;
  }): ProjectIntegrationActionDto;
}
