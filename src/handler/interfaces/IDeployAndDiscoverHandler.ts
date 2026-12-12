import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  DeployAndDiscoverResultDto,
  ReleaseTargetInputDto,
  SshDeployConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  IssueNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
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
export interface IDeployAndDiscoverHandler {
  handle(
    context: DeployAndDiscoverContextDto,
  ): Promise<LogicResult<DeployAndDiscoverResultDto>>;
}
