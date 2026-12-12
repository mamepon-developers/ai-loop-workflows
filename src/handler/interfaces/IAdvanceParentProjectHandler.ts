import type {
  AiLoopConfigDto,
  ClientIssueEventDto,
  ParentProjectHierarchyDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface AdvanceParentProjectContextDto {
  readonly repository: RepositorySlug;
  readonly config: AiLoopConfigDto;
  readonly defaultBranch: BranchName;
  readonly hierarchy: ParentProjectHierarchyDto | null;
  readonly parentEvents?: readonly ClientIssueEventDto[];
  readonly existingIntegrationPrNumber?: PullRequestNumber | null;
  readonly repoRoot?: string;
}

export interface AdvanceParentProjectResultDto {
  readonly action:
    | "no_parent"
    | "not_ready"
    | "skip_no_integration_branch"
    | "already_open"
    | "opened_integration_pr";
  readonly integrationPrNumber: PullRequestNumber | null;
}

export interface IAdvanceParentProjectHandler {
  handle(
    context: AdvanceParentProjectContextDto,
  ): Promise<LogicResult<AdvanceParentProjectResultDto>>;
}
