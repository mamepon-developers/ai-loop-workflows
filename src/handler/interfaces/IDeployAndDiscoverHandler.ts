import type { AiLoopConfigDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  IssueNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type { AdvanceParentProjectContextDto } from "./IAdvanceParentProjectHandler.ts";
export type SshDeployConfigDto = {
  readonly host: string;
  readonly user?: string;
  readonly keyPath: string;
  readonly command: string;
};
export type ReleaseTargetInputDto = {
  readonly issueNumber: IssueNumber;
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
};
export type DeployAndDiscoverContextDto = {
  readonly repository: RepositorySlug;
  readonly config: AiLoopConfigDto;
  readonly discoverOnly?: boolean;
  readonly releaseTargets: readonly ReleaseTargetInputDto[];
  readonly openAiBacklogCount: number;
  readonly recentIssueTitles: readonly string[];
  readonly sshDeploy?: SshDeployConfigDto | null;
  readonly loadParentAdvanceContext?: (
    issueNumber: IssueNumber,
  ) => Promise<AdvanceParentProjectContextDto | null>;
  readonly runUrl?: string;
  readonly cwd?: string;
};
export type DeployAndDiscoverResultDto = {
  readonly releasedIssueNumbers: readonly IssueNumber[];
  readonly advancedParentCount: number;
  readonly discoveredIssueNumber: IssueNumber | null;
};
export interface IDeployAndDiscoverHandler {
  handle(
    context: DeployAndDiscoverContextDto,
  ): Promise<LogicResult<DeployAndDiscoverResultDto>>;
}
