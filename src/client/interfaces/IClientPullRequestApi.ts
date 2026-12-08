import type { ClientBranchCreateResultDto } from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface IClientPullRequestApi {
  branchExists(
    repository: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean>;
  createBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<ClientBranchCreateResultDto>;
}
