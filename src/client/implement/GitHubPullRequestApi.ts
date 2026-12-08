import { inject, injectable } from "inversify";
import type { ClientBranchCreateResultDto } from "../../../core/entities/dto/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../../../core/entities/utility/index.ts";
import type {
  BranchName,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientPullRequestApi } from "../interfaces/IClientPullRequestApi.ts";

const encodeRef = (branch: BranchName): string =>
  branch.getValue().split("/").map(encodeURIComponent).join("/");

@injectable()
export class GitHubPullRequestApi implements IClientPullRequestApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  async branchExists(
    repository: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean> {
    try {
      const r = await this.http.rest<{ object?: { sha?: string } }>(
        `/repos/${repository.getValue()}/git/ref/heads/${encodeRef(branch)}`,
      );
      return Boolean(r?.object?.sha);
    } catch (err) {
      if (err instanceof GitHubHttpError && err.status !== 404) throw err;
      return false;
    }
  }

  async createBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<ClientBranchCreateResultDto> {
    const slug = repository.getValue(),
      baseRef = await this.http.rest<{ object?: { sha?: string } }>(
        `/repos/${slug}/git/ref/heads/${encodeRef(baseBranch)}`,
      );
    if (!baseRef?.object?.sha)
      throw new Error(
        `Could not resolve SHA of base branch "${baseBranch.getValue()}" in ${slug}.`,
      );
    try {
      await this.http.rest(`/repos/${slug}/git/refs`, {
        method: "POST",
        body: JSON.stringify({
          ref: `refs/heads/${branch.getValue()}`,
          sha: baseRef.object.sha,
        }),
      });
      return "created";
    } catch (err) {
      if (
        err instanceof GitHubHttpError &&
        err.status === 422 &&
        /already exists/i.test(err.message)
      )
        return "exists";
      throw err;
    }
  }
}
