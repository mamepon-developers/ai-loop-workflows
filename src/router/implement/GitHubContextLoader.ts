import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { inject, injectable, optional } from "inversify";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  DEFAULT_BASE_BRANCH,
  DEFAULT_CONFIG_PATH,
  GITHUB_MAX_PER_PAGE,
  LABEL_PREFIX_STATUS,
  LABEL_STATUS_BACKLOG,
  LABEL_STATUS_RELEASE,
  MAX_BOARD_ITEMS_PAGES,
  PROJECT_V2_FIELDS_QUERY_LIMIT,
  PROJECT_V2_ISSUE_LABELS_LIMIT,
  PROJECT_V2_ITEM_FIELD_VALUES_LIMIT,
  RECENT_ISSUES_DISCOVERY_LIMIT,
  RELEASE_ISSUES_QUERY_LIMIT,
  REPO_PROJECTS_V2_QUERY_LIMIT,
  SUB_ISSUES_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  BoardConfigDto,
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
import type {
  ReconcileCandidateInputDto,
  ReconcileKanbanContextDto,
} from "../../handler/interfaces/IReconcileKanbanHandler.ts";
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
const normKey = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, ""),
  toState = (s?: string): GitHubItemStateDto =>
    String(s ?? "open").toLowerCase() === "closed" ? "closed" : "open";
const extractNames = (labels?: RawIssue["labels"]): string[] =>
  (labels ?? [])
    .map((l) => (typeof l === "string" ? l : (l?.name ?? "")))
    .map((s) => s.trim())
    .filter(Boolean);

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
      status: this.kanbanLogic.resolveLatestStatus(labels, events),
      impact: risk.impact,
      severity: risk.severity,
    };
  }
  private async fetchDefaultBranch(repo: RepositorySlug): Promise<BranchName> {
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
      ),
    };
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
  ): Promise<AdvanceParentProjectContextDto | null> {
    const h = await this.fetchHierarchy(repo, childNum);
    if (!h.parent) return null;
    const defBranch = defaultBranch ?? (await this.fetchDefaultBranch(repo)),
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
    const parentEvents = await this.fetchIssueEvents(
      repo,
      h.parent.issueNumber,
    ).catch(() => []);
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
  private async fetchBoardItems(
    repo: RepositorySlug,
    board: BoardConfigDto,
  ): Promise<
    Array<{
      issueNumber: IssueNumber;
      labels: string[];
      state: GitHubItemStateDto;
      boardOption: string;
      updatedAt?: string;
    }>
  > {
    const [o, n] = repo.getValue().split("/"),
      r = await this.http
        .graphql<{
          repository?: {
            projectsV2?: {
              nodes?: Array<{
                id: string;
                number: number;
                closed?: boolean;
              } | null>;
            };
          };
        }>(
          `query($o: String!, $n: String!) { repository(owner: $o, name: $n) { projectsV2(first: ${REPO_PROJECTS_V2_QUERY_LIMIT}) { nodes { id number closed fields(first: ${PROJECT_V2_FIELDS_QUERY_LIMIT}) { nodes { ... on ProjectV2SingleSelectField { id name } } } } } } }`,
          { o, n },
        )
        .catch(() => null);
    const open = (r?.repository?.projectsV2?.nodes ?? []).filter(
        (p): p is { id: string; number: number; closed?: boolean } =>
          Boolean(p && !p.closed),
      ),
      proj = board.projectNumber
        ? open.find((p) => p.number === board.projectNumber)
        : open[0];
    if (!proj) return [];
    const items: Array<{
        issueNumber: IssueNumber;
        labels: string[];
        state: GitHubItemStateDto;
        boardOption: string;
        updatedAt?: string;
      }> = [],
      statusKey = normKey(board.fields.status);
    let cursor: string | null = null;
    for (let page = 0; page < MAX_BOARD_ITEMS_PAGES; page++) {
      const q: {
        node?: {
          items?: {
            pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
            nodes?: Array<{
              fieldValues?: {
                nodes?: Array<{
                  name?: string | null;
                  updatedAt?: string | null;
                  field?: { name?: string | null } | null;
                } | null>;
              };
              content?: {
                number?: number;
                state?: string;
                repository?: { nameWithOwner?: string };
                labels?: { nodes?: Array<{ name?: string } | null> };
              } | null;
            } | null>;
          };
        };
      } = await this.http.graphql(
        `query($p: ID!, $c: String) { node(id: $p) { ... on ProjectV2 { items(first: ${GITHUB_MAX_PER_PAGE}, after: $c) { pageInfo { hasNextPage endCursor } nodes { fieldValues(first: ${PROJECT_V2_ITEM_FIELD_VALUES_LIMIT}) { nodes { ... on ProjectV2ItemFieldSingleSelectValue { name updatedAt field { ... on ProjectV2SingleSelectField { name } } } } } content { ... on Issue { number state repository { nameWithOwner } labels(first: ${PROJECT_V2_ISSUE_LABELS_LIMIT}) { nodes { name } } } } } } } } }`,
        { p: proj.id, c: cursor },
      );
      for (const node of q.node?.items?.nodes ?? []) {
        if (
          !node?.content?.number ||
          node.content.repository?.nameWithOwner?.toLowerCase() !==
            repo.getValue().toLowerCase()
        )
          continue;
        const fv = (node.fieldValues?.nodes ?? []).find(
          (f) => f?.field?.name && normKey(f.field.name) === statusKey,
        );
        items.push({
          issueNumber: new IssueNumber(node.content.number),
          labels: (node.content.labels?.nodes ?? [])
            .map((l) => l?.name ?? "")
            .filter(Boolean),
          state: toState(node.content.state),
          boardOption: fv?.name ?? "",
          updatedAt: fv?.updatedAt ?? undefined,
        });
      }
      if (
        !q.node?.items?.pageInfo?.hasNextPage ||
        !q.node.items.pageInfo.endCursor
      )
        break;
      cursor = q.node.items.pageInfo.endCursor;
    }
    return items;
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
      num = new IssueNumber(Number(this.env.STAGE_ISSUE_NUMBER)),
      eventAction = this.env.STAGE_EVENT_ACTION ?? "labeled",
      isClosed = eventAction.trim().toLowerCase() === "closed";
    const [events, h] = await Promise.all([
      this.fetchIssueEvents(repo, num),
      isClosed ? this.fetchHierarchy(repo, num) : Promise.resolve(null),
    ]);
    const { dto, raw } = await this.fetchIssue(repo, num, events);
    return {
      issue: dto,
      config,
      eventAction,
      triggerLabel: this.env.STAGE_TRIGGER_LABEL ?? "",
      issueEvents: events,
      hasParent: h ? Boolean(h.parent) : Boolean(raw.parent_issue_url),
      subIssueCount: h
        ? h.subIssues.length
        : (raw.sub_issues_summary?.total ?? 0),
      parentAdvanceContext:
        isClosed && h?.parent
          ? await this.buildParentAdvanceContext(repo, config, num)
          : null,
    };
  }
  async loadReconcileKanbanContext(): Promise<ReconcileKanbanContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      modeRaw = (this.env.STAGE_RECONCILE_MODE ?? "").trim();
    const [boardItems, openRaw] = await Promise.all([
      this.fetchBoardItems(repo, config.board),
      this.http.rest<RawIssue[]>(
        `/repos/${repo.getValue()}/issues?state=open&per_page=${GITHUB_MAX_PER_PAGE}`,
      ),
    ]);
    const byNum = new Map<number, ReconcileCandidateInputDto>();
    for (const b of boardItems) {
      const labels = b.labels.map((l) => new LabelName(l));
      byNum.set(b.issueNumber.getValue(), {
        issueNumber: b.issueNumber,
        labels,
        state: b.state,
        boardStatusOptionName: b.boardOption,
        boardStatusUpdatedAt: b.updatedAt,
        boardStatus: this.kanbanLogic.resolveStatusFromBoardOption(
          b.boardOption,
          config.board.statuses,
        ),
        labelStatus: this.kanbanLogic.resolveLatestStatus(labels),
      });
    }
    for (const i of openRaw.filter((x) => !x.pull_request)) {
      const names = extractNames(i.labels);
      if (
        byNum.has(i.number) ||
        !names.some((l) => l.toLowerCase().startsWith(LABEL_PREFIX_STATUS))
      )
        continue;
      const labels = names.map((l) => new LabelName(l));
      byNum.set(i.number, {
        issueNumber: new IssueNumber(i.number),
        labels,
        state: toState(i.state),
        boardStatusOptionName: "",
        boardStatus: null,
        labelStatus: this.kanbanLogic.resolveLatestStatus(labels),
      });
    }
    return {
      repository: repo,
      config,
      candidates: [...byNum.values()].filter((c) => c.state === "open"),
      reconcileModeOverride: modeRaw
        ? this.configLogic.normalizeReconcileMode(modeRaw)
        : null,
      dryRun: this.env.STAGE_DRY_RUN === "true",
      loadIssueEvents: (n) => this.fetchIssueEvents(repo, n),
      loadParentAdvanceContext: (n) =>
        this.buildParentAdvanceContext(repo, config, n),
    };
  }
  async loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      num = new IssueNumber(Number(this.env.STAGE_ISSUE_NUMBER));
    const [events, comments, h, defaultBranch] = await Promise.all([
      this.fetchIssueEvents(repo, num),
      this.fetchIssueComments(repo, num),
      this.fetchHierarchy(repo, num),
      this.fetchDefaultBranch(repo),
    ]);
    const { dto, raw } = await this.fetchIssue(repo, num, events);
    return {
      issue: dto,
      issueNodeId: raw.node_id,
      config,
      defaultBranch,
      issueEvents: events,
      issueComments: comments,
      hasParent: Boolean(h.parent),
      existingSubIssueCount: h.subIssues.length,
      runUrl: this.runUrl(repo),
      reloadParentBody: async () => (await this.fetchIssue(repo, num)).dto.body,
    };
  }
  async loadWriteSpecContext(): Promise<WriteSpecContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      num = new IssueNumber(Number(this.env.STAGE_ISSUE_NUMBER)),
      eventAction = (this.env.STAGE_EVENT_ACTION || "opened")
        .trim()
        .toLowerCase();
    const load = async () => {
      const [events, h, boardItems] = await Promise.all([
        this.fetchIssueEvents(repo, num),
        this.fetchHierarchy(repo, num),
        this.fetchBoardItems(repo, config.board),
      ]);
      return {
        issue: (await this.fetchIssue(repo, num, events)).dto,
        hasParent: Boolean(h.parent),
        subIssueCount: h.subIssues.length,
        issueEvents: events,
        boardStatusOptionName:
          boardItems.find((b) => b.issueNumber.equals(num))?.boardOption ??
          null,
      };
    };
    const [state, issueComments] = await Promise.all([
      load(),
      this.fetchIssueComments(repo, num),
    ]);
    return {
      ...state,
      config,
      eventAction,
      issueComments,
      reloadLatestState: load,
    };
  }
  async loadImplementContext(): Promise<ImplementContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
      num = new IssueNumber(Number(this.env.STAGE_ISSUE_NUMBER)),
      slug = repo.getValue();
    const [events, comments, h, defaultBranch] = await Promise.all([
      this.fetchIssueEvents(repo, num),
      this.fetchIssueComments(repo, num),
      this.fetchHierarchy(repo, num),
      this.fetchDefaultBranch(repo),
    ]);
    const { dto } = await this.fetchIssue(repo, num, events),
      parentEvents = h.parent
        ? await this.fetchIssueEvents(repo, h.parent.issueNumber).catch(
            () => [],
          )
        : undefined;
    const projectBranchExists = h.parent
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
      parentIssueNumber: h.parent?.issueNumber ?? null,
      parentLabels: h.parent?.labels,
      parentEvents,
      projectBranchExists,
      issueComments: comments,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
      reloadIssueBody: async () => (await this.fetchIssue(repo, num)).dto.body,
      detectReviewResume,
    };
  }
  private async fetchPrBundle(repo: RepositorySlug): Promise<{
    pr: PullRequestContextDto;
    prState: GitHubItemStateDto;
    mergeable: boolean | null;
    mergeableState: string | null;
    linkedIssue: IssueContextDto | null;
    linkedIssueComments: IssueCommentInputDto[];
  }> {
    const prNum = new PullRequestNumber(Number(this.env.STAGE_PR_NUMBER)),
      raw = await this.http.rest<{
        number: number;
        state?: string;
        title?: string;
        body?: string | null;
        mergeable?: boolean | null;
        mergeable_state?: string | null;
        head: { ref: string };
        base: { ref: string };
        labels?: RawIssue["labels"];
      }>(`/repos/${repo.getValue()}/pulls/${prNum.getValue()}`);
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
      this.fetchIssueComments(repo, linkedNum),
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
      b = await this.fetchPrBundle(repo);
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
      b = await this.fetchPrBundle(repo),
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
      [b, defaultBranch] = await Promise.all([
        this.fetchPrBundle(repo),
        this.fetchDefaultBranch(repo),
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
            )
          : Promise.resolve(null),
    };
  }
  async loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto> {
    this.ensureClaudeCli();
    const repo = this.repo(),
      config = this.loadConfig(),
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
        const m = this.shell.capture("git log -1 --pretty=%B").match(/#(\d+)/);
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
        this.buildParentAdvanceContext(repo, config, n),
    };
  }
}
