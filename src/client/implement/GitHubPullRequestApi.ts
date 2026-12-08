import { inject, injectable } from "inversify";
import type {
  ClientBranchCreateResultDto,
  ClientCreatePullRequestInputDto,
  ClientCreatePullRequestResultDto,
  ClientPullRequestRefDto,
  ClientUpdatePullRequestInputDto,
} from "../../../core/entities/dto/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../../../core/entities/utility/index.ts";
import {
  type BranchName,
  PullRequestNumber,
  type RepositorySlug,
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

  async findOpenByHead(
    repository: RepositorySlug,
    headBranch: BranchName,
    baseBranch?: BranchName,
  ): Promise<ClientPullRequestRefDto | null> {
    const slug = repository.getValue(),
      q = new URLSearchParams({
        state: "open",
        head: `${slug.split("/")[0]}:${headBranch.getValue()}`,
        ...(baseBranch ? { base: baseBranch.getValue() } : {}),
      }),
      prs = await this.http.rest<Array<{ number: number; html_url?: string }>>(
        `/repos/${slug}/pulls?${q.toString()}`,
      );
    if (!Array.isArray(prs) || !prs[0]?.number) return null;
    return {
      pullRequestNumber: new PullRequestNumber(prs[0].number),
      htmlUrl: prs[0].html_url ?? "",
    };
  }

  async create(
    repository: RepositorySlug,
    { headBranch, baseBranch, title, body }: ClientCreatePullRequestInputDto,
  ): Promise<ClientCreatePullRequestResultDto> {
    const slug = repository.getValue();
    try {
      const pr = await this.http.rest<{ number: number; html_url: string }>(
        `/repos/${slug}/pulls`,
        {
          method: "POST",
          body: JSON.stringify({
            head: headBranch.getValue(),
            base: baseBranch.getValue(),
            title,
            body,
          }),
        },
      );
      return {
        kind: "created",
        pullRequest: {
          pullRequestNumber: new PullRequestNumber(pr.number),
          htmlUrl: pr.html_url,
        },
      };
    } catch (err) {
      if (
        err instanceof GitHubHttpError &&
        err.status === 422 &&
        /already exists/i.test(err.message)
      ) {
        return { kind: "conflict", error: err };
      }
      throw err;
    }
  }

  async update(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    { title, body }: ClientUpdatePullRequestInputDto,
  ): Promise<ClientPullRequestRefDto> {
    const pr = await this.http.rest<{ number: number; html_url: string }>(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ title, body }) },
    );
    return {
      pullRequestNumber: new PullRequestNumber(pr.number),
      htmlUrl: pr.html_url,
    };
  }

  async requestReviewers(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    reviewers: readonly string[],
  ): Promise<void> {
    const unique = [
      ...new Set(
        reviewers
          .map((r) => r.trim())
          .filter((r) => Boolean(r) && !r.toLowerCase().endsWith("[bot]")),
      ),
    ];
    if (unique.length === 0) return;
    await this.http
      .rest(
        `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/requested_reviewers`,
        { method: "POST", body: JSON.stringify({ reviewers: unique }) },
      )
      .catch(() => {});
  }

  async replyToReviewComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commentId: number,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/comments/${commentId}/replies`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }

  async squashMerge(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commitTitle?: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/merge`,
      {
        method: "PUT",
        body: JSON.stringify({
          merge_method: "squash",
          ...(commitTitle ? { commit_title: commitTitle } : {}),
        }),
      },
    );
  }
}
