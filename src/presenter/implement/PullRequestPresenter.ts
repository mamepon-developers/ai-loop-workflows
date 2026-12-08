import { inject, injectable } from "inversify";
import {
  DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_PREFIX_AUTO_RELEASE,
  LINKED_ISSUE_REFERENCE_PATTERN,
} from "../../../core/entities/constants/index.ts";
import type {
  IGitHubHttpClient,
  IShellExecutor,
  ITemplateRenderer,
} from "../../../core/entities/utility/index.ts";
import {
  GitHubHttpError,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import type {
  BranchName,
  IssueNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import { PullRequestNumber } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanPresenter } from "../interfaces/IKanbanPresenter.ts";
import type {
  CreatedPullRequestDto,
  IPullRequestPresenter,
  ProjectIntegrationPrRenderInputDto,
} from "../interfaces/IPullRequestPresenter.ts";

const sanitizeTitle = (raw: string): string =>
    raw
      // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ASCII/C1 control-character sanitization in PR titles
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
      .replace(/["`$\\]/g, "")
      .replace(/\s{2,}/g, " ")
      .trim(),
  encodeRef = (branch: BranchName): string =>
    branch.getValue().split("/").map(encodeURIComponent).join("/");

function extractOverview(
  body: string | null | undefined,
  maxChars = 1500,
): string {
  const cleaned = String(body ?? "")
      .replace(/\r\n?/g, "\n")
      .replace(/<!--[\s\S]*?-->/g, ""),
    lines = cleaned.split("\n"),
    h = lines.findIndex((l) =>
      /^##\s+(?:\d+\.\s*)?概要(?:・目的)?\s*$/.test(l.trim()),
    );
  let sec = cleaned;
  if (h >= 0) {
    const rest = lines.slice(h + 1),
      end = rest.findIndex((l) => /^#{1,2}\s/.test(l.trim()));
    sec = (end >= 0 ? rest.slice(0, end) : rest).join("\n");
  }
  const secLines = sec.split("\n");
  let i = 0;
  while (i < secLines.length && secLines[i].trim() === "") i++;
  if (i < secLines.length && secLines[i].trim().startsWith("|"))
    while (i < secLines.length && secLines[i].trim().startsWith("|")) i++;
  const text = secLines.slice(i).join("\n").trim(),
    chars = Array.from(text);
  return !text
    ? "(概要なし)"
    : chars.length <= maxChars
      ? text
      : `${chars
          .slice(0, maxChars - 1)
          .join("")
          .trimEnd()}…`;
}

@injectable()
export class PullRequestPresenter implements IPullRequestPresenter {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient) private readonly http: IGitHubHttpClient,
    @inject(DI_TYPES.TemplateRenderer) private readonly tpl: ITemplateRenderer,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
  ) {}

  renderTitle(
    template: string | null | undefined,
    vars: {
      readonly ISSUE_NUMBER: number;
      readonly ISSUE_TITLE: string;
      readonly HEAD_BRANCH?: string;
      readonly BASE_BRANCH?: string;
    },
    fallbackTemplate: string,
  ): string {
    const v = {
      ISSUE_NUMBER: vars.ISSUE_NUMBER,
      ISSUE_TITLE: vars.ISSUE_TITLE,
      HEAD_BRANCH: vars.HEAD_BRANCH ?? "",
      BASE_BRANCH: vars.BASE_BRANCH ?? "",
    };
    return (
      sanitizeTitle(this.tpl.renderTemplateString(String(template ?? ""), v)) ||
      sanitizeTitle(this.tpl.renderTemplateString(fallbackTemplate, v))
    );
  }
  ensureLinkedIssueReference(
    body: string,
    issueNumber: IssueNumber,
    keyword: "Refs" | "Closes" = "Refs",
  ): string {
    const num = issueNumber.getValue(),
      cur = String(body ?? ""),
      m = cur.matchAll(LINKED_ISSUE_REFERENCE_PATTERN).next().value;
    if (m && Number(m[1]) === num) return cur;
    const rest = cur.replace(/^\s*\n/, "");
    return rest ? `${keyword} #${num}\n\n${rest}` : `${keyword} #${num}`;
  }
  renderIssuePr({
    issueNumber,
    issueTitle,
    headBranch,
    baseBranch,
    parentProjectIssueNumber,
    template,
    repoRoot,
  }: Parameters<IPullRequestPresenter["renderIssuePr"]>[0]): {
    readonly title: string;
    readonly body: string;
  } {
    const num = issueNumber.getValue(),
      note = parentProjectIssueNumber?.isValid()
        ? `\n\n> 🔀 親 Project #${parentProjectIssueNumber.getValue()} の統合ブランチ向け PR です（base: \`${baseBranch.getValue()}\`）。`
        : "";
    const title = this.renderTitle(
      template?.titleTemplate,
      {
        ISSUE_NUMBER: num,
        ISSUE_TITLE: issueTitle,
        HEAD_BRANCH: headBranch.getValue(),
        BASE_BRANCH: baseBranch.getValue(),
      },
      DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
    );
    return {
      title,
      body: this.ensureLinkedIssueReference(
        this.tpl.renderMarkdownTemplateWithOverride(
          "github/pull-request/body.md",
          template?.bodyTemplatePath,
          {
            ISSUE_NUMBER: num,
            ISSUE_TITLE: issueTitle,
            HEAD_BRANCH: headBranch.getValue(),
            BASE_BRANCH: baseBranch.getValue(),
            BASE_BRANCH_NOTE: note,
          },
          { repoRoot },
        ),
        issueNumber,
        "Refs",
      ),
    };
  }
  renderProjectIntegrationPr({
    parentIssueNumber,
    parentTitle,
    parentBody,
    subIssues,
    headBranch,
    baseBranch,
    template,
    repoRoot,
  }: ProjectIntegrationPrRenderInputDto): {
    readonly title: string;
    readonly body: string;
  } {
    const num = parentIssueNumber.getValue(),
      cleanTitle = String(parentTitle ?? "")
        .replace(/\s+/g, " ")
        .trim(),
      sorted = [...subIssues].sort((a, b) => a.number - b.number);
    const list =
      sorted.length === 0
        ? "(子 Issue なし)"
        : sorted
            .map((s) => {
              const t = String(s.title ?? "")
                .replace(/\s+/g, " ")
                .trim();
              return t ? `- #${s.number} ${t}` : `- #${s.number}`;
            })
            .join("\n");
    const vars = {
      ISSUE_NUMBER: num,
      ISSUE_TITLE: cleanTitle,
      PROJECT_OVERVIEW: extractOverview(parentBody),
      SUB_ISSUE_LIST: list,
      HEAD_BRANCH: headBranch.getValue(),
      BASE_BRANCH: baseBranch.getValue(),
    };
    return {
      title: this.renderTitle(
        template?.titleTemplate,
        vars,
        DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
      ),
      body: this.ensureLinkedIssueReference(
        this.tpl.renderMarkdownTemplateWithOverride(
          "github/pull-request/project-body.md",
          template?.bodyTemplatePath,
          vars,
          { repoRoot },
        ),
        parentIssueNumber,
        "Closes",
      ),
    };
  }
  async createRemoteBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<{ readonly created: boolean }> {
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
      return { created: true };
    } catch (err) {
      if (
        err instanceof GitHubHttpError &&
        err.status === 422 &&
        /already exists/i.test(err.message)
      )
        return { created: false };
      throw err;
    }
  }
  pushBranch(
    branch: BranchName,
    options: { readonly forceWithLease?: boolean; readonly cwd?: string } = {},
  ): void {
    this.shell.run(
      `git push ${options.forceWithLease ? "--force-with-lease " : ""}-u origin ${shellQuote(branch.getValue())}`,
      { cwd: options.cwd },
    );
  }
  async createOrUpdatePullRequest(
    repository: RepositorySlug,
    {
      headBranch,
      baseBranch,
      title,
      body,
      skipExistingLookup,
    }: Parameters<IPullRequestPresenter["createOrUpdatePullRequest"]>[1],
  ): Promise<CreatedPullRequestDto> {
    const slug = repository.getValue(),
      q = new URLSearchParams({
        state: "open",
        head: `${slug.split("/")[0]}:${headBranch.getValue()}`,
        base: baseBranch.getValue(),
      });
    if (!skipExistingLookup) {
      const existing = await this.http.rest<
        Array<{ number: number; html_url?: string }>
      >(`/repos/${slug}/pulls?${q.toString()}`);
      if (Array.isArray(existing) && existing[0]?.number) {
        const pr = await this.http.rest<{ number: number; html_url: string }>(
          `/repos/${slug}/pulls/${existing[0].number}`,
          { method: "PATCH", body: JSON.stringify({ title, body }) },
        );
        return {
          pullRequestNumber: new PullRequestNumber(pr.number),
          htmlUrl: pr.html_url,
          created: false,
        };
      }
    }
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
        pullRequestNumber: new PullRequestNumber(pr.number),
        htmlUrl: pr.html_url,
        created: true,
      };
    } catch (err) {
      if (
        err instanceof GitHubHttpError &&
        err.status === 422 &&
        /already exists/i.test(err.message)
      ) {
        const raced = await this.http.rest<
          Array<{ number: number; html_url?: string }>
        >(`/repos/${slug}/pulls?${q.toString()}`);
        if (Array.isArray(raced) && raced[0]?.number)
          return {
            pullRequestNumber: new PullRequestNumber(raced[0].number),
            htmlUrl: raced[0].html_url ?? "",
            created: false,
          };
      }
      throw err;
    }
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
    if (unique.length > 0)
      await this.http
        .rest(
          `/repos/${repository.getValue()}/pulls/${pullRequestNumber.getValue()}/requested_reviewers`,
          { method: "POST", body: JSON.stringify({ reviewers: unique }) },
        )
        .catch(() => {});
  }
  async setAutoReleaseGateLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    eligible: boolean,
  ): Promise<void> {
    const slug = repository.getValue(),
      num = pullRequestNumber.getValue();
    await this.kanbanPresenter.ensureLabel(
      repository,
      LABEL_AUTO_RELEASE_ELIGIBLE,
    );
    await this.kanbanPresenter.ensureLabel(
      repository,
      LABEL_AUTO_RELEASE_BLOCKED,
    );
    const pr = await this.http.rest<{ labels?: Array<{ name?: string }> }>(
        `/repos/${slug}/issues/${num}`,
      ),
      labels = [
        ...(pr.labels ?? [])
          .map((l) => l.name ?? "")
          .filter(
            (l) => Boolean(l) && !l.startsWith(LABEL_PREFIX_AUTO_RELEASE),
          ),
        eligible ? LABEL_AUTO_RELEASE_ELIGIBLE : LABEL_AUTO_RELEASE_BLOCKED,
      ];
    await this.http.rest(`/repos/${slug}/issues/${num}/labels`, {
      method: "PUT",
      body: JSON.stringify({ labels }),
    });
  }
  async clearAutoReleaseGateLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void> {
    const slug = repository.getValue(),
      num = pullRequestNumber.getValue(),
      pr = await this.http.rest<{ labels?: Array<{ name?: string }> }>(
        `/repos/${slug}/issues/${num}`,
      );
    for (const stale of (pr.labels ?? [])
      .map((l) => l.name ?? "")
      .filter((l) => l.toLowerCase().startsWith(LABEL_PREFIX_AUTO_RELEASE)))
      await this.http
        .rest(
          `/repos/${slug}/issues/${num}/labels/${encodeURIComponent(stale)}`,
          { method: "DELETE" },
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
