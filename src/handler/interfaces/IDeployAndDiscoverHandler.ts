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
  /** 秘密鍵の内容。ssh 実行直前に一時ファイルへ書き出し、実行後すぐ削除する。 */
  readonly privateKey: string;
  /** `known_hosts` 形式のホスト鍵。指定時は `StrictHostKeyChecking=yes` で検証する。 */
  readonly knownHosts?: string;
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
