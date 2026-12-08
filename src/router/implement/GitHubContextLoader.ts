import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { inject, injectable, optional } from "inversify";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  DEFAULT_BASE_BRANCH,
  DEFAULT_CONFIG_PATH,
  GITHUB_MAX_PER_PAGE,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  LABEL_STATUS_BACKLOG,
  LABEL_STATUS_RELEASE,
  PROJECT_V2_ISSUE_LABELS_LIMIT,
  RECENT_ISSUES_DISCOVERY_LIMIT,
  RELEASE_ISSUES_QUERY_LIMIT,
  SUB_ISSUES_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  GitHubItemStateDto,
  IssueContextDto,
  PullRequestContextDto,
} from "../../../core/entities/dto/index.ts";
import type {
  IGitHubHttpClient,
  IShellExecutor,
} from "../../../core/entities/utility/index.ts";
import {
  BranchName,
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { AdvanceParentProjectContextDto } from "../../handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { DecomposeProjectContextDto } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type {
  DeployAndDiscoverContextDto,
  ReleaseTargetInputDto,
} from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { EvaluateGateContextDto } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type { ImplementContextDto } from "../../handler/interfaces/IImplementHandler.ts";
import type { PromoteReleaseContextDto } from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { ResolveCacheContextDto } from "../../handler/interfaces/IResolveCacheHandler.ts";
import type { RevisePrContextDto } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { SyncKanbanContextDto } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { WriteSpecContextDto } from "../../handler/interfaces/IWriteSpecHandler.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { ICacheLogic } from "../../logic/interfaces/ICacheLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type {
  IKanbanLogic,
  IssueCommentInputDto,
  IssueEventInputDto,
} from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  IPrMergeLogic,
  PullRequestInlineCommentInputDto,
  PullRequestReviewInputDto,
} from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IGitHubContextLoader } from "../interfaces/IGitHubContextLoader.ts";

type RawIssue = {
  number: number;
  node_id?: string;
  id?: number;
  title?: string;
  body?: string | null;
  state?: string;
  pull_request?: unknown;
  parent_issue_url?: string | null;
  sub_issues_summary?: { total?: number };
  labels?: Array<{ name?: string } | string>;
};
type RawPullRequest = {
  number: number;
  state?: string;
  title?: string;
  body?: string | null;
  mergeable?: boolean | null;
  mergeable_state?: string | null;
  head: { ref: string };
  base: { ref: string };
  labels?: RawIssue["labels"];
};
type GitHubEventPayload = {
  action?: string;
  label?: { name?: string };
  issue?: RawIssue;
  pull_request?: RawPullRequest;
  repository?: { default_branch?: string };
  head_commit?: { message?: string };
};
type GqlIssueNode = {
  id?: string;
  number?: number;
  title?: string;
  body?: string | null;
  state?: string;
  labels?: { nodes?: Array<{ name?: string } | null> };
};
const LOCKFILES = [
  "pnpm-lock.yaml",
  "yarn.lock",
  "package-lock.json",
  "npm-shrinkwrap.json",
] as const;
const TRACKED_PREFIXES = [
  LABEL_PREFIX_STATUS,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
] as const;
const toState = (s?: string): GitHubItemStateDto =>
  String(s ?? "open").toLowerCase() === "closed" ? "closed" : "open";
const extractNames = (labels?: RawIssue["labels"]): string[] =>
  (labels ?? [])
    .map((l) => (typeof l === "string" ? l : (l?.name ?? "")))
    .map((s) => s.trim())
    .filter(Boolean);
const needsEventsForDisambiguation = (
  labels: readonly string[],
  triggerLabel = "",
): boolean => {
  const trig = triggerLabel.trim().toLowerCase(),
    lowers = labels.map((l) => l.toLowerCase());
  return TRACKED_PREFIXES.some(
    (p) =>
      lowers.filter((l) => l.startsWith(p)).length > 1 &&
      !(trig.startsWith(p) && lowers.includes(trig)),
  );
};

@injectable()
export class GitHubContextLoader implements IGitHubContextLoader {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.CacheLogic) private readonly cacheLogic: ICacheLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.GitHubHttpClient) private readonly http: IGitHubHttpClient,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.ProcessEnv) @optional() env?: NodeJS.ProcessEnv,
  ) {
    this.env = env ?? process.env;
  }
  private loadConfig(): AiLoopConfigDto {
    const p = this.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
    return existsSync(p)
      ? this.configLogic.normalizeConfig(
          this.configLogic.parseConfigJson(readFileSync(p, "utf8"), p),
        )
      : this.configLogic.normalizeConfig({});
  }
  private readEventPayload(): GitHubEventPayload | null {
    const p = (this.env.GITHUB_EVENT_PATH ?? "").trim();
    if (!p || !existsSync(p)) return null;
    try {
      const parsed = JSON.parse(readFileSync(p, "utf8"));
      return parsed && typeof parsed === "object"
        ? (parsed as GitHubEventPayload)
        : null;
    } catch {
      return null;
    }
  }
  private repo(): RepositorySlug {
    return new RepositorySlug(this.env.GITHUB_REPOSITORY ?? "");
  }
  private runUrl(repo: RepositorySlug): string {
    return `${this.env.GITHUB_SERVER_URL || "https://github.com"}/${repo.getValue()}/actions/runs/${this.env.GITHUB_RUN_ID || ""}`;
  }
  private commitAuthor(): { readonly name: string; readonly email: string } {
    const slug = (this.env.GH_APP_SLUG ?? "").trim();
    return slug
      ? { name: `${slug}[bot]`, email: `${slug}[bot]@users.noreply.github.com` }
      : { name: "ai-loop-bot", email: "ai-loop-bot@users.noreply.github.com" };
  }
  private ensureClaudeCli(): void {
    const prefix = (
      this.env.CLAUDE_CLI_CACHE_PREFIX ??
      `${homedir()}/.cache/ai-loop/claude-cli`
    ).trim();
    let claudeOnPath = false;
    try {
      claudeOnPath = Boolean(this.shell.capture("command -v claude"));
    } catch {
      claudeOnPath = false;
    }
    const plan = this.cacheLogic.planClaudeCliInstall({
      claudeOnPath,
      prefix,
      cachedBinaryExists: Boolean(prefix && existsSync(`${prefix}/bin/claude`)),
      packageName: "@anthropic-ai/claude-code",
    });
    if (plan.action === "install") this.shell.run(plan.command);
    if (
      "binDir" in plan &&
      plan.binDir &&
      !(process.env.PATH ?? "").split(":").includes(plan.binDir)
    )
      process.env.PATH = `${plan.binDir}:${process.env.PATH ?? ""}`;
  }
  private toIssueDto(
    repo: RepositorySlug,
    raw: {
      number: number;
      title?: string;
      body?: string | null;
      state?: string;
      labels: readonly string[];
    },
    events?: readonly IssueEventInputDto[],
    triggerLabel = "",
  ): IssueContextDto {
    const labels = raw.labels.map((n) => new LabelName(n)),
      risk = this.riskLogic.extractRiskFromLabels(labels);
    return {
      repository: repo,
      issueNumber: new IssueNumber(raw.number),
      state: toState(raw.state),
      title: raw.title ?? "",
      body: raw.body ?? "",
      labels,
      status: this.kanbanLogic.resolveLatestStatus(
        labels,
        events,
        triggerLabel,
      ),
      impact: risk.impact,
      severity: risk.severity,
    };
  }
  private async resolveDefaultBranch(
    repo: RepositorySlug,
    ev?: GitHubEventPayload | null,
  ): Promise<BranchName> {
    const fromEvent = ev?.repository?.default_branch?.trim();
    if (fromEvent) return new BranchName(fromEvent);
    return new BranchName(
      (
        await this.http.rest<{ default_branch?: string }>(
          `/repos/${repo.getValue()}`,
        )
      ).default_branch || DEFAULT_BASE_BRANCH,
    );
  }
  private async fetchBranchExists(
    repo: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean> {
    try {
      const r = await this.http.rest<{ object?: { sha?: string } }>(
        `/repos/${repo.getValue()}/git/ref/heads/${branch.getValue().split("/").map(encodeURIComponent).join("/")}`,
      );
      return Boolean(r?.object?.sha);
    } catch {
      return false;
    }
  }
  private async fetchIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    events?: readonly IssueEventInputDto[],
    triggerLabel = "",
  ): Promise<{ dto: IssueContextDto; raw: RawIssue }> {
    const raw = await this.http.rest<RawIssue>(
      `/repos/${repo.getValue()}/issues/${num.getValue()}`,
    );
    return {
      raw,
      dto: this.toIssueDto(
        repo,
        {
          number: raw.number,
          title: raw.title,
          body: raw.body,
          state: raw.state,
          labels: extractNames(raw.labels),
        },
        events,
        triggerLabel,
      ),
    };
  }
  private async resolveTriggerIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    ev: GitHubEventPayload | null,
    triggerLabel = "",
  ): Promise<{
    dto: IssueContextDto;
    raw: RawIssue;
    events: IssueEventInputDto[];
    fromEvent: boolean;
  }> {
    if (ev?.issue && ev.issue.number === num.getValue()) {
      const names = extractNames(ev.issue.labels),
        events = needsEventsForDisambiguation(names, triggerLabel)
          ? await this.fetchIssueEvents(repo, num)
          : [];
      return {
        raw: ev.issue,
        events,
        fromEvent: true,
        dto: this.toIssueDto(
          repo,
          {
            number: ev.issue.number,
            title: ev.issue.title,
            body: ev.issue.body,
            state: ev.issue.state,
            labels: names,
          },
          events,
          triggerLabel,
        ),
      };
    }
    const events = await this.fetchIssueEvents(repo, num),
      { dto, raw } = await this.fetchIssue(repo, num, events, triggerLabel);
    return { dto, raw, events, fromEvent: false };
  }
  private fetchIssueEvents(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<IssueEventInputDto[]> {
    return this.http.rest<IssueEventInputDto[]>(
      `/repos/${repo.getValue()}/issues/${num.getValue()}/events?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
  }
  private fetchIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<IssueCommentInputDto[]> {
    return this.http.rest<IssueCommentInputDto[]>(
      `/repos/${repo.getValue()}/issues/${num.getValue()}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
    );
  }
  private async fetchHierarchy(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<{
    parent: IssueContextDto | null;
    subIssues: IssueContextDto[];
    parentSubIssues: IssueContextDto[];
  }> {
    const [o, n] = repo.getValue().split("/"),
      f = `number title body state labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) { nodes { name } }`;
    const gql = await this.http
      .graphql<{
        repository?: {
          issue?: GqlIssueNode & {
            parent?:
              | (GqlIssueNode & {
                  subIssues?: { nodes?: Array<GqlIssueNode | null> };
                })
              | null;
            subIssues?: { nodes?: Array<GqlIssueNode | null> };
          };
        };
      }>(
        `query($o: String!, $n: String!, $num: Int!) { repository(owner: $o, name: $n) { issue(number: $num) { parent { ${f} subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } subIssues(first: ${SUB_ISSUES_QUERY_LIMIT}) { nodes { ${f} } } } } }`,
        { o, n, num: num.getValue() },
        { "GraphQL-Features": "sub_issues" },
      )
      .catch(() => null);
    const mapNode = (x?: GqlIssueNode | null): IssueContextDto | null =>
      x?.number
        ? this.toIssueDto(repo, {
            number: x.number,
            title: x.title,
            body: x.body,
            state: x.state,
            labels: (x.labels?.nodes ?? [])
              .map((l) => l?.name ?? "")
              .filter(Boolean),
          })
        : null;
    return {
      parent: mapNode(gql?.repository?.issue?.parent),
      subIssues: (gql?.repository?.issue?.subIssues?.nodes ?? [])
        .map(mapNode)
        .filter((x): x is IssueContextDto => Boolean(x)),
      parentSubIssues: (gql?.repository?.issue?.parent?.subIssues?.nodes ?? [])
        .map(mapNode)
        .filter((x): x is IssueContextDto => Boolean(x)),
    };
  }
  private async buildParentAdvanceContext(
    repo: RepositorySlug,
    config: AiLoopConfigDto,
    childNum: IssueNumber,
    defaultBranch?: BranchName,
    ev?: GitHubEventPayload | null,
  ): Promise<AdvanceParentProjectContextDto | null> {
    const h = await this.fetchHierarchy(repo, childNum);
    if (!h.parent) return null;
    const defBranch =
        defaultBranch ?? (await this.resolveDefaultBranch(repo, ev)),
      intBranch = this.branchLogic.expandPattern(
        config.branches.projectBase,
        h.parent.issueNumber,
      ),
      exists = await this.fetchBranchExists(repo, intBranch);
    const slug = repo.getValue(),
      prs = exists
        ? await this.http
            .rest<Array<{ number: number }>>(
              `/repos/${slug}/pulls?${new URLSearchParams({ state: "open", head: `${slug.split("/")[0]}:${intBranch.getValue()}`, base: defBranch.getValue() }).toString()}`,
            )
            .catch(() => [])
        : [];
    const parentLabels = h.parent.labels.map((l) => l.getValue()),
      parentEvents = needsEventsForDisambiguation(parentLabels)
        ? await this.fetchIssueEvents(repo, h.parent.issueNumber).catch(
            () => [],
          )
        : [];
    return {
      repository: repo,
      config,
      defaultBranch: defBranch,
      hierarchy: {
        parent: h.parent,
        subIssues: h.parentSubIssues,
        integrationBranch: exists ? intBranch : null,
      },
      parentEvents,
      existingIntegrationPrNumber: prs[0]?.number
        ? new PullRequestNumber(prs[0].number)
        : null,
    };
  }
  async loadResolveCacheContext(): Promise<ResolveCacheContextDto> {
    let packageManager: string | undefined;
    try {
      packageManager = this.loadConfig().packageManager;
    } catch {
      packageManager = undefined;
    }
    const existingLockfiles = LOCKFILES.filter((f) => existsSync(f)),
      dec = this.cacheLogic.resolvePackageManagerCache(
        existingLockfiles,
        packageManager,
      );
    const lockfileHash =
      dec.cacheDependencyPath && existsSync(dec.cacheDependencyPath)
        ? createHash("sha256")
            .update(readFileSync(dec.cacheDependencyPath))
            .digest("hex")
        : undefined;
    let npmCacheDir: string | undefined;
    if (dec.cache === "npm") {
      try {
        npmCacheDir = this.shell.capture("npm config get cache");
      } catch {
        npmCacheDir = undefined;
      }
    }
    return {
      homeDir: homedir(),
      platform: process.platform,
      arch: process.arch,
      nodeMajor: process.versions.node.split(".")[0] || "24",
      existingLockfiles,
      packageManager,
      lockfileHash,
      npmCacheDir,
      pnpmHome: this.env.PNPM_HOME,
      outputFilePath: this.env.GITHUB_OUTPUT,
    };
  }
  async loadSyncKanbanContext(): Promise<SyncKanbanContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(this.env.STAGE_ISSUE_NUMBER || ev?.issue?.number),
      ),
      eventAction = this.env.STAGE_EVENT_ACTION || ev?.action || "labeled",
      triggerLabel = this.env.STAGE_TRIGGER_LABEL || ev?.label?.name || "",
      isClosed = eventAction.trim().toLowerCase() === "closed";
    const { dto, raw, events, fromEvent } = await this.resolveTriggerIssue(
      repo,
      num,
      ev,
      triggerLabel,
    );
    const mayHaveParent = fromEvent ? Boolean(raw.parent_issue_url) : true,
      parentAdvanceContext =
        isClosed && mayHaveParent
          ? await this.buildParentAdvanceContext(
              repo,
              config,
              num,
              undefined,
              ev,
            )
          : null;
    return {
      issue: dto,
      config,
      eventAction,
      triggerLabel,
      issueEvents: events,
      hasParent:
        Boolean(parentAdvanceContext?.hierarchy) ||
        Boolean(raw.parent_issue_url),
      subIssueCount: raw.sub_issues_summary?.total ?? 0,
      parentAdvanceContext,
    };
  }
  async loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(this.env.STAGE_ISSUE_NUMBER || ev?.issue?.number),
      ),
      triggerLabel = ev?.label?.name ?? "";
    const [{ dto, raw, events, fromEvent }, comments, defaultBranch] =
      await Promise.all([
        this.resolveTriggerIssue(repo, num, ev, triggerLabel),
        this.fetchIssueComments(repo, num),
        this.resolveDefaultBranch(repo, ev),
      ]);
    const h =
      !fromEvent && raw.sub_issues_summary?.total === undefined
        ? await this.fetchHierarchy(repo, num)
        : null;
    return {
      issue: dto,
      issueNodeId: raw.node_id,
      config,
      defaultBranch,
      issueEvents: events,
      issueComments: comments,
      hasParent: h ? Boolean(h.parent) : Boolean(raw.parent_issue_url),
      existingSubIssueCount: h
        ? h.subIssues.length
        : (raw.sub_issues_summary?.total ?? 0),
      runUrl: this.runUrl(repo),
      reloadParentBody: async () => (await this.fetchIssue(repo, num)).dto.body,
    };
  }
  async loadWriteSpecContext(): Promise<WriteSpecContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(this.env.STAGE_ISSUE_NUMBER || ev?.issue?.number),
      ),
      eventAction = (this.env.STAGE_EVENT_ACTION || ev?.action || "opened")
        .trim()
        .toLowerCase(),
      triggerLabel = ev?.label?.name ?? "";
    const [{ dto, raw, events, fromEvent }, issueComments] = await Promise.all([
      this.resolveTriggerIssue(repo, num, ev, triggerLabel),
      eventAction === "opened" && ev?.issue?.number === num.getValue()
        ? Promise.resolve<IssueCommentInputDto[]>([])
        : this.fetchIssueComments(repo, num),
    ]);
    const h =
      !fromEvent && raw.sub_issues_summary?.total === undefined
        ? await this.fetchHierarchy(repo, num)
        : null;
    const reloadLatestState = async () => {
      const fresh = await this.fetchIssue(repo, num),
        names = fresh.dto.labels.map((l) => l.getValue()),
        freshEvents = needsEventsForDisambiguation(names)
          ? await this.fetchIssueEvents(repo, num)
          : [];
      const issue =
        freshEvents.length > 0
          ? this.toIssueDto(
              repo,
              {
                number: fresh.raw.number,
                title: fresh.raw.title,
                body: fresh.raw.body,
                state: fresh.raw.state,
                labels: names,
              },
              freshEvents,
            )
          : fresh.dto;
      return {
        issue,
        hasParent: Boolean(fresh.raw.parent_issue_url),
        subIssueCount: fresh.raw.sub_issues_summary?.total ?? 0,
        issueEvents: freshEvents,
      };
    };
    return {
      issue: dto,
      hasParent: h ? Boolean(h.parent) : Boolean(raw.parent_issue_url),
      subIssueCount: h
        ? h.subIssues.length
        : (raw.sub_issues_summary?.total ?? 0),
      issueEvents: events,
      config,
      eventAction,
      issueComments,
      reloadLatestState,
    };
  }
  async loadImplementContext(): Promise<ImplementContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(this.env.STAGE_ISSUE_NUMBER || ev?.issue?.number),
      ),
      slug = repo.getValue(),
      triggerLabel = ev?.label?.name ?? "";
    const [{ dto, raw, fromEvent }, comments, defaultBranch] =
      await Promise.all([
        this.resolveTriggerIssue(repo, num, ev, triggerLabel),
        this.fetchIssueComments(repo, num),
        this.resolveDefaultBranch(repo, ev),
      ]);
    const h =
      !fromEvent || raw.parent_issue_url
        ? await this.fetchHierarchy(repo, num)
        : null;
    const parentEvents =
      h?.parent &&
      needsEventsForDisambiguation(h.parent.labels.map((l) => l.getValue()))
        ? await this.fetchIssueEvents(repo, h.parent.issueNumber).catch(
            () => [],
          )
        : undefined;
    const projectBranchExists = h?.parent
      ? await this.fetchBranchExists(
          repo,
          this.branchLogic.expandPattern(
            config.branches.projectBase,
            h.parent.issueNumber,
          ),
        )
      : false;
    const detectReviewResume: NonNullable<
      ImplementContextDto["detectReviewResume"]
    > = async (workingBranch) => {
      const prs = await this.http.rest<Array<{ number: number }>>(
        `/repos/${slug}/pulls?${new URLSearchParams({ state: "open", head: `${slug.split("/")[0]}:${workingBranch.getValue()}` }).toString()}`,
      );
      const prVal = prs[0]?.number;
      if (!prVal) return null;
      const [reviews, inlineComments, prComments] = await Promise.all([
        this.http.rest<PullRequestReviewInputDto[]>(
          `/repos/${slug}/pulls/${prVal}/reviews?per_page=${GITHUB_MAX_PER_PAGE}`,
        ),
        this.http.rest<PullRequestInlineCommentInputDto[]>(
          `/repos/${slug}/pulls/${prVal}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
        ),
        this.fetchIssueComments(repo, new IssueNumber(prVal)),
      ]);
      const targetReview = this.prMergeLogic.selectPendingRevisionReview({
        reviews,
        prComments,
      });
      if (!targetReview) return null;
      const iteration = reviews.filter(
        (r) =>
          String(r.state ?? "").toUpperCase() === "CHANGES_REQUESTED" &&
          !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
      ).length;
      return {
        pullRequestNumber: new PullRequestNumber(prVal),
        targetReview,
        inlineComments,
        reviewFeedbackMarkdown: this.prMergeLogic.formatReviewFeedback({
          reviews,
          inlineComments,
          targetReviewId: targetReview.id,
        }),
        iteration,
      };
    };
    return {
      issue: dto,
      config,
      defaultBranch,
      parentIssueNumber: h?.parent?.issueNumber ?? null,
      parentLabels: h?.parent?.labels,
      parentEvents,
      projectBranchExists,
      issueComments: comments,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
      reloadIssueBody: async () => (await this.fetchIssue(repo, num)).dto.body,
      detectReviewResume,
    };
  }
  private async resolvePrBundle(
    repo: RepositorySlug,
    ev: GitHubEventPayload | null,
    opts: {
      readonly requireMergeable?: boolean;
      readonly includeLinkedComments?: boolean;
    } = {},
  ): Promise<{
    pr: PullRequestContextDto;
    prState: GitHubItemStateDto;
    mergeable: boolean | null;
    mergeableState: string | null;
    linkedIssue: IssueContextDto | null;
    linkedIssueComments: IssueCommentInputDto[];
  }> {
    const prNum = new PullRequestNumber(
        Number(this.env.STAGE_PR_NUMBER || ev?.pull_request?.number),
      ),
      evPr =
        ev?.pull_request && ev.pull_request.number === prNum.getValue()
          ? ev.pull_request
          : null,
      canUseEventPr =
        evPr !== null &&
        (!opts.requireMergeable ||
          (evPr.mergeable !== null && evPr.mergeable !== undefined));
    const raw = canUseEventPr
      ? evPr
      : await this.http.rest<RawPullRequest>(
          `/repos/${repo.getValue()}/pulls/${prNum.getValue()}`,
        );
    const linkedNum = this.prMergeLogic.extractLinkedIssueNumber(raw.body),
      pr: PullRequestContextDto = {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber: linkedNum,
        headBranch: new BranchName(raw.head.ref),
        baseBranch: new BranchName(raw.base.ref),
        title: raw.title ?? "",
        body: raw.body ?? "",
        labels: extractNames(raw.labels).map((l) => new LabelName(l)),
      };
    if (!linkedNum)
      return {
        pr,
        prState: toState(raw.state),
        mergeable: raw.mergeable ?? null,
        mergeableState: raw.mergeable_state ?? null,
        linkedIssue: null,
        linkedIssueComments: [],
      };
    const [iss, linkedIssueComments] = await Promise.all([
      this.fetchIssue(repo, linkedNum),
      opts.includeLinkedComments === false
        ? Promise.resolve<IssueCommentInputDto[]>([])
        : this.fetchIssueComments(repo, linkedNum),
    ]);
    return {
      pr,
      prState: toState(raw.state),
      mergeable: raw.mergeable ?? null,
      mergeableState: raw.mergeable_state ?? null,
      linkedIssue: iss.dto,
      linkedIssueComments,
    };
  }
  async loadEvaluateGateContext(): Promise<EvaluateGateContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      b = await this.resolvePrBundle(repo, ev);
    return {
      pullRequest: b.pr,
      linkedIssue: b.linkedIssue,
      linkedIssueComments: b.linkedIssueComments,
      config,
    };
  }
  async loadRevisePrContext(): Promise<RevisePrContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      b = await this.resolvePrBundle(repo, ev),
      slug = repo.getValue(),
      prVal = b.pr.pullRequestNumber.getValue();
    const [reviews, inlineComments] = await Promise.all([
      this.http.rest<
        Array<PullRequestReviewInputDto & { html_url?: string | null }>
      >(
        `/repos/${slug}/pulls/${prVal}/reviews?per_page=${GITHUB_MAX_PER_PAGE}`,
      ),
      this.http.rest<
        Array<
          PullRequestInlineCommentInputDto & { in_reply_to_id?: number | null }
        >
      >(
        `/repos/${slug}/pulls/${prVal}/comments?per_page=${GITHUB_MAX_PER_PAGE}`,
      ),
    ]);
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      linkedIssueComments: b.linkedIssueComments,
      config,
      reviews,
      inlineComments,
      targetReviewId: this.env.STAGE_REVIEW_ID
        ? Number(this.env.STAGE_REVIEW_ID)
        : null,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
    };
  }
  async loadPromoteReleaseContext(): Promise<PromoteReleaseContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      [b, defaultBranch] = await Promise.all([
        this.resolvePrBundle(repo, ev, {
          requireMergeable: true,
          includeLinkedComments: false,
        }),
        this.resolveDefaultBranch(repo, ev),
      ]);
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      config,
      defaultBranch,
      mergeable: b.mergeable,
      mergeableState: b.mergeableState,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
      loadParentAdvanceContext: () =>
        b.linkedIssue
          ? this.buildParentAdvanceContext(
              repo,
              config,
              b.linkedIssue.issueNumber,
              defaultBranch,
              ev,
            )
          : Promise.resolve(null),
    };
  }
  async loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      slug = repo.getValue(),
      ai = config.aiLabel.getValue(),
      discoverOnly = this.env.STAGE_DISCOVER_ONLY === "true",
      releaseTargets: ReleaseTargetInputDto[] = [];
    if (!discoverOnly) {
      const relRaw = await this.http.rest<RawIssue[]>(
        `/repos/${slug}/issues?state=open&labels=${encodeURIComponent(`${LABEL_STATUS_RELEASE},${ai}`)}&per_page=${RELEASE_ISSUES_QUERY_LIMIT}`,
      );
      let nums = relRaw
        .filter((i) => !i.pull_request)
        .map((i) => new IssueNumber(i.number));
      if (nums.length === 0) {
        const commitMsg =
            ev?.head_commit?.message ||
            this.shell.capture("git log -1 --pretty=%B"),
          m = commitMsg.match(/#(\d+)/);
        if (m) {
          try {
            const cand = await this.fetchIssue(
              repo,
              new IssueNumber(Number(m[1])),
            );
            if (
              !cand.raw.pull_request &&
              this.riskLogic.hasLabel(cand.dto.labels, config.aiLabel)
            )
              nums = [cand.dto.issueNumber];
          } catch {
            /* ignore */
          }
        }
      }
      for (const issueNumber of nums) releaseTargets.push({ issueNumber });
    }
    let sshDeploy: DeployAndDiscoverContextDto["sshDeploy"] = null;
    if (
      this.env.DEPLOY_SSH_HOST &&
      this.env.DEPLOY_SSH_KEY &&
      this.env.DEPLOY_SSH_COMMAND
    ) {
      const keyPath = `${this.env.RUNNER_TEMP || "/tmp"}/deploy_ssh_key`;
      writeFileSync(keyPath, this.env.DEPLOY_SSH_KEY, { mode: 0o600 });
      sshDeploy = {
        host: this.env.DEPLOY_SSH_HOST,
        user: this.env.DEPLOY_SSH_USER || "ubuntu",
        keyPath,
        command: this.env.DEPLOY_SSH_COMMAND,
      };
    }
    const [backlog, recent] = await Promise.all([
      this.http.rest<RawIssue[]>(
        `/repos/${slug}/issues?state=open&labels=${encodeURIComponent(`${LABEL_STATUS_BACKLOG},${ai}`)}&per_page=${AI_BACKLOG_ISSUES_QUERY_LIMIT}`,
      ),
      this.http.rest<RawIssue[]>(
        `/repos/${slug}/issues?state=all&per_page=${RECENT_ISSUES_DISCOVERY_LIMIT}`,
      ),
    ]);
    return {
      repository: repo,
      config,
      discoverOnly,
      releaseTargets,
      openAiBacklogCount: backlog.filter((i) => !i.pull_request).length,
      recentIssueTitles: recent
        .filter((i) => !i.pull_request)
        .map((i) => i.title ?? "")
        .filter(Boolean),
      sshDeploy,
      runUrl: this.runUrl(repo),
      loadParentAdvanceContext: (n) =>
        this.buildParentAdvanceContext(repo, config, n, undefined, ev),
    };
  }
}
