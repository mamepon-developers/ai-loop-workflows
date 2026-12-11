import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { inject, injectable, optional } from "inversify";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  DEFAULT_CONFIG_PATH,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  LABEL_STATUS_BACKLOG,
  LABEL_STATUS_RELEASE,
  RECENT_ISSUES_DISCOVERY_LIMIT,
  RELEASE_ISSUES_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import {
  type AiLoopConfigDto,
  type ClientEventPayloadDto,
  type ClientIssueDto,
  type ClientItemStateDto,
  type ClientPullRequestDto,
  type ClientPullRequestReviewDto,
  type ClientReviewCommentDto,
  type IssueContextDto,
  type PatchArtifactDto,
  type PatchModeChangeDto,
  type PullRequestContextDto,
  parseThinkResult,
  type ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  resolveImplementArtifactPaths,
  resolvePromoteReleaseArtifactPaths,
  resolveRevisePrArtifactPaths,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  BranchName,
  CommitSha,
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { AdvanceParentProjectContextDto } from "../../handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { DecomposeProjectContextDto } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type {
  DeployAndDiscoverContextDto,
  ReleaseTargetInputDto,
} from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { EvaluateGateContextDto } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type {
  ImplementContextDto,
  ImplementPrepareDto,
  ImplementReviewResumeDto,
} from "../../handler/interfaces/IImplementHandler.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleasePrepareDto,
} from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { ResolveCacheContextDto } from "../../handler/interfaces/IResolveCacheHandler.ts";
import type {
  RevisePrContextDto,
  RevisePrPrepareDto,
  RevisePrRevisionSummaryDto,
} from "../../handler/interfaces/IRevisePrHandler.ts";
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
import type {
  ImplementApplyStageInputDto,
  ImplementThinkStageInputDto,
  IWorkflowContextLoader,
  PromoteReleaseApplyStageInputDto,
  PromoteReleaseThinkStageInputDto,
  RevisePrApplyStageInputDto,
  RevisePrThinkStageInputDto,
} from "../interfaces/IWorkflowContextLoader.ts";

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
const toState = (s?: string): ClientItemStateDto =>
  String(s ?? "open").toLowerCase() === "closed" ? "closed" : "open";
const extractNames = (
  labels?: ReadonlyArray<{ readonly name?: string } | string>,
): string[] =>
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
export class WorkflowContextLoader implements IWorkflowContextLoader {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.CacheLogic) private readonly cacheLogic: ICacheLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.ClientRunContext)
    private readonly runContext: IClientRunContext,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) @optional() env?: NodeJS.ProcessEnv,
  ) {
    this.env = env ?? {};
  }
  private loadConfig(): AiLoopConfigDto {
    const p = this.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH;
    return existsSync(p)
      ? this.configLogic.normalizeConfig(
          this.configLogic.parseConfigJson(readFileSync(p, "utf8"), p),
        )
      : this.configLogic.normalizeConfig({});
  }
  /**
   * PR を対象とするステージ（review-gate / revise-pr / approve-release）用に、
   * PR の head ではなく **ベースブランチ** 上の設定ファイルを読み込む。
   * PR 自身が `.github/ai-loop.config.json` を書き換えてガードレール（protectedGlobs・riskMatrix 等）や
   * 品質ゲートのコマンドを改変できないようにするため。取得できない場合は既定値（安全側）を使う。
   */
  private loadConfigFromBaseRef(baseRef: string): AiLoopConfigDto {
    const p = (this.env.STAGE_CONFIG_PATH || DEFAULT_CONFIG_PATH).replace(
      /^\.\//,
      "",
    );
    try {
      const raw = this.shell.capture(
        `git fetch --no-tags --quiet origin ${shellQuote(baseRef)} && git show ${shellQuote(`FETCH_HEAD:${p}`)}`,
      );
      return this.configLogic.normalizeConfig(
        this.configLogic.parseConfigJson(raw, `${baseRef}:${p}`),
      );
    } catch (err) {
      console.warn(
        `[config] Could not load ${p} from base branch "${baseRef}" (${err instanceof Error ? err.message : String(err)}); falling back to default configuration.`,
      );
      return this.configLogic.normalizeConfig({});
    }
  }
  /** PR のベースブランチ名を解決する（イベントペイロード優先、無ければ API で取得）。 */
  private async resolvePrBaseRef(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
  ): Promise<string> {
    const prNum = Number(this.env.STAGE_PR_NUMBER || ev?.pull_request?.number);
    if (ev?.pull_request && ev.pull_request.number === prNum)
      return ev.pull_request.base.ref;
    return (
      await this.prApi.get(repo, new PullRequestNumber(prNum))
    ).baseBranch.getValue();
  }
  private async loadPrStageConfig(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
  ): Promise<AiLoopConfigDto> {
    return this.loadConfigFromBaseRef(await this.resolvePrBaseRef(repo, ev));
  }
  private readEventPayload(): ClientEventPayloadDto | null {
    return this.runContext.readEventPayload();
  }
  private repo(): RepositorySlug {
    return this.runContext.repository();
  }
  private runUrl(repo: RepositorySlug): string {
    return this.runContext.runUrl(repo);
  }
  private commitAuthor(): { readonly name: string; readonly email: string } {
    const slug = (this.env.GH_APP_SLUG ?? "").trim();
    return slug
      ? { name: `${slug}[bot]`, email: `${slug}[bot]@users.noreply.github.com` }
      : { name: "ai-loop-bot", email: "ai-loop-bot@users.noreply.github.com" };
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
    ev?: ClientEventPayloadDto | null,
  ): Promise<BranchName> {
    return this.runContext.resolveDefaultBranch(repo, ev);
  }
  private async fetchBranchExists(
    repo: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean> {
    return this.prApi.branchExists(repo, branch).catch(() => false);
  }
  private async fetchIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    events?: readonly IssueEventInputDto[],
    triggerLabel = "",
  ): Promise<{ dto: IssueContextDto; raw: ClientIssueDto }> {
    const raw = await this.issueApi.getIssue(repo, num);
    return {
      raw,
      dto: this.toIssueDto(
        repo,
        {
          number: raw.issueNumber.getValue(),
          title: raw.title,
          body: raw.body,
          state: raw.state,
          labels: raw.labels,
        },
        events,
        triggerLabel,
      ),
    };
  }
  private async resolveTriggerIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    ev: ClientEventPayloadDto | null,
    triggerLabel = "",
  ): Promise<{
    dto: IssueContextDto;
    raw: ClientIssueDto;
    events: IssueEventInputDto[];
    fromEvent: boolean;
  }> {
    if (ev?.issue && ev.issue.number === num.getValue()) {
      const names = extractNames(ev.issue.labels),
        events = needsEventsForDisambiguation(names, triggerLabel)
          ? await this.fetchIssueEvents(repo, num)
          : [],
        raw: ClientIssueDto = {
          issueNumber: num,
          nodeId: ev.issue.node_id ?? "",
          state: toState(ev.issue.state),
          title: ev.issue.title ?? "",
          body: ev.issue.body ?? "",
          labels: names,
          isPullRequest: Boolean(ev.issue.pull_request),
          hasParent:
            ev.issue.parent_issue_url === undefined
              ? undefined
              : Boolean(ev.issue.parent_issue_url),
          subIssueCount: ev.issue.sub_issues_summary?.total,
        };
      return {
        raw,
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
    return this.issueApi.listEvents(repo, num);
  }
  private fetchIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<IssueCommentInputDto[]> {
    // 外部ユーザーのコメントは AI プロンプトへ渡さない（プロンプトインジェクション対策）。
    return this.issueApi
      .listComments(repo, num)
      .then((cs) => this.kanbanLogic.filterTrustedAuthors(cs));
  }
  /** 信頼済み作成者（OWNER / MEMBER / COLLABORATOR）または bot のレビューのみを返す。 */
  private async listTrustedReviews(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
  ): Promise<ClientPullRequestReviewDto[]> {
    return this.kanbanLogic.filterTrustedAuthors(
      await this.prApi.listReviews(repo, prNum),
    );
  }
  /** 信頼済み作成者（OWNER / MEMBER / COLLABORATOR）または bot のインラインコメントのみを返す。 */
  private async listTrustedReviewComments(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
  ): Promise<ClientReviewCommentDto[]> {
    return this.kanbanLogic.filterTrustedAuthors(
      await this.prApi.listReviewComments(repo, prNum),
    );
  }
  /**
   * `pull_request_review` イベントで起動された場合、レビュー投稿者が信頼済みでなければ拒否理由を返す。
   * レビュー以外のイベント（workflow_dispatch 等）では null（判定対象外）。
   */
  rejectUntrustedReviewTrigger(): string | null {
    const review = this.readEventPayload()?.review;
    if (!review) return null;
    if (this.kanbanLogic.isTrustedAuthorAssociation(review.author_association))
      return null;
    return `Ignored review by untrusted author "${review.user?.login ?? "unknown"}" (author_association=${review.author_association ?? "none"}).`;
  }
  private async fetchHierarchy(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<{
    parent: IssueContextDto | null;
    subIssues: IssueContextDto[];
    parentSubIssues: IssueContextDto[];
  }> {
    const h = await this.issueApi.getHierarchy(repo, num),
      mapDto = (x: ClientIssueDto): IssueContextDto =>
        this.toIssueDto(repo, {
          number: x.issueNumber.getValue(),
          title: x.title,
          body: x.body,
          state: x.state,
          labels: x.labels,
        });
    return {
      parent: h.parent ? mapDto(h.parent) : null,
      subIssues: h.subIssues.map(mapDto),
      parentSubIssues: h.parentSubIssues.map(mapDto),
    };
  }
  private async buildParentAdvanceContext(
    repo: RepositorySlug,
    config: AiLoopConfigDto,
    childNum: IssueNumber,
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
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
    const existingPr = exists
      ? await this.prApi
          .findOpenByHead(repo, intBranch, defBranch)
          .catch(() => null)
      : null;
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
      existingIntegrationPrNumber: existingPr?.pullRequestNumber ?? null,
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
      outputFilePath: this.runContext.outputFilePath(),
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
      triggerLabel = this.env.STAGE_TRIGGER_LABEL || ev?.label?.name || "";
    const { dto, raw, events } = await this.resolveTriggerIssue(
      repo,
      num,
      ev,
      triggerLabel,
    );
    // Only an explicit `false` (`parent_issue_url: null`) means "no parent"; `undefined` must still be explored.
    const mayHaveParent = raw.hasParent !== false;
    return {
      issue: dto,
      config,
      eventAction,
      triggerLabel,
      issueEvents: events,
      hasParent: Boolean(raw.hasParent),
      subIssueCount: raw.subIssueCount ?? 0,
      // Resolved lazily after the Kanban sync so the hierarchy reflects the updated labels.
      loadParentAdvanceContext: mayHaveParent
        ? () => this.buildParentAdvanceContext(repo, config, num, undefined, ev)
        : undefined,
    };
  }
  async loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(this.env.STAGE_ISSUE_NUMBER || ev?.issue?.number),
      ),
      triggerLabel = this.env.STAGE_TRIGGER_LABEL || ev?.label?.name || "";
    const [{ dto, raw, events, fromEvent }, comments, defaultBranch] =
      await Promise.all([
        this.resolveTriggerIssue(repo, num, ev, triggerLabel),
        this.fetchIssueComments(repo, num),
        this.resolveDefaultBranch(repo, ev),
      ]);
    const h =
      !fromEvent && raw.subIssueCount === undefined
        ? await this.fetchHierarchy(repo, num)
        : null;
    return {
      issue: dto,
      issueNodeId: raw.nodeId || undefined,
      config,
      defaultBranch,
      issueEvents: events,
      issueComments: comments,
      hasParent: h ? Boolean(h.parent) : Boolean(raw.hasParent),
      existingSubIssueCount: h ? h.subIssues.length : (raw.subIssueCount ?? 0),
      runUrl: this.runUrl(repo),
      reloadParentBody: async () => (await this.fetchIssue(repo, num)).dto.body,
    };
  }
  async loadWriteSpecContext(): Promise<WriteSpecContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(this.env.STAGE_ISSUE_NUMBER || ev?.issue?.number),
      ),
      eventAction = (this.env.STAGE_EVENT_ACTION || ev?.action || "labeled")
        .trim()
        .toLowerCase(),
      triggerLabel = this.env.STAGE_TRIGGER_LABEL || ev?.label?.name || "";
    const [{ dto, raw, events, fromEvent }, issueComments] = await Promise.all([
      this.resolveTriggerIssue(repo, num, ev, triggerLabel),
      eventAction !== "labeled"
        ? Promise.resolve<IssueCommentInputDto[]>([])
        : this.fetchIssueComments(repo, num),
    ]);
    const h =
      !fromEvent && raw.subIssueCount === undefined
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
                number: fresh.raw.issueNumber.getValue(),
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
        hasParent: Boolean(fresh.raw.hasParent),
        subIssueCount: fresh.raw.subIssueCount ?? 0,
        issueEvents: freshEvents,
      };
    };
    return {
      issue: dto,
      hasParent: h ? Boolean(h.parent) : Boolean(raw.hasParent),
      subIssueCount: h ? h.subIssues.length : (raw.subIssueCount ?? 0),
      issueEvents: events,
      config,
      eventAction,
      issueComments,
      reloadLatestState,
    };
  }
  async loadImplementContext(): Promise<ImplementContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(this.env.STAGE_ISSUE_NUMBER || ev?.issue?.number),
      ),
      triggerLabel = this.env.STAGE_TRIGGER_LABEL || ev?.label?.name || "";
    const [{ dto, raw, fromEvent }, comments, defaultBranch] =
      await Promise.all([
        this.resolveTriggerIssue(repo, num, ev, triggerLabel),
        this.fetchIssueComments(repo, num),
        this.resolveDefaultBranch(repo, ev),
      ]);
    const h =
      !fromEvent || raw.hasParent ? await this.fetchHierarchy(repo, num) : null;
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
      const openPr = await this.prApi.findOpenByHead(repo, workingBranch);
      if (!openPr) return null;
      const prNum = openPr.pullRequestNumber;
      const [reviews, inlineComments, prComments] = await Promise.all([
        this.listTrustedReviews(repo, prNum),
        this.listTrustedReviewComments(repo, prNum),
        this.prApi
          .listComments(repo, prNum)
          .then((cs) => this.kanbanLogic.filterTrustedAuthors(cs)),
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
        pullRequestNumber: prNum,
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
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim() || undefined,
      reloadIssueBody: async () => (await this.fetchIssue(repo, num)).dto.body,
      detectReviewResume,
    };
  }
  private readPreparedBundle(artifactDir: string): ImplementThinkStageInputDto {
    const paths = resolveImplementArtifactPaths(artifactDir);
    if (!existsSync(paths.contextPath))
      throw new Error(`Missing prepare context artifact: ${paths.contextPath}`);
    const raw = JSON.parse(readFileSync(paths.contextPath, "utf8")) as Record<
      string,
      unknown
    >;
    const repo = new RepositorySlug(String(raw.repository ?? "")),
      issueNumber = Number(raw.issueNumber),
      rawIssue = (raw.issue ?? {}) as {
        state?: string;
        title?: string;
        body?: string;
        labels?: readonly string[];
      },
      issue = this.toIssueDto(repo, {
        number: issueNumber,
        title: rawIssue.title ?? "",
        body: rawIssue.body ?? "",
        state: rawIssue.state ?? "open",
        labels: Array.isArray(rawIssue.labels) ? rawIssue.labels : [],
      }),
      config = this.configLogic.normalizeConfig(
        (raw.config ?? {}) as Readonly<Record<string, unknown>>,
      ),
      rawResume = raw.resume as {
        pullRequestNumber?: number;
        targetReview?: PullRequestReviewInputDto;
        inlineComments?: readonly PullRequestInlineCommentInputDto[];
        reviewFeedbackMarkdown?: string;
        iteration?: number;
      } | null,
      resume: ImplementReviewResumeDto | null =
        rawResume && typeof rawResume.pullRequestNumber === "number"
          ? {
              pullRequestNumber: new PullRequestNumber(
                rawResume.pullRequestNumber,
              ),
              targetReview: rawResume.targetReview ?? { id: 0 },
              inlineComments: Array.isArray(rawResume.inlineComments)
                ? rawResume.inlineComments
                : [],
              reviewFeedbackMarkdown: rawResume.reviewFeedbackMarkdown ?? "",
              iteration: Number(rawResume.iteration ?? 1),
            }
          : null,
      author = raw.commitAuthor as { name?: string; email?: string } | null;
    const context: ImplementContextDto = {
      issue,
      config,
      defaultBranch: new BranchName(String(raw.defaultBranch || "main")),
      parentIssueNumber:
        typeof raw.parentIssueNumber === "number"
          ? new IssueNumber(raw.parentIssueNumber)
          : null,
      issueComments: Array.isArray(raw.issueComments)
        ? (raw.issueComments as IssueCommentInputDto[])
        : [],
      commitAuthor:
        author &&
        typeof author.name === "string" &&
        typeof author.email === "string"
          ? { name: author.name, email: author.email }
          : undefined,
      runUrl:
        typeof raw.runUrl === "string" && raw.runUrl
          ? raw.runUrl
          : this.runUrl(repo),
      artifactDir,
    };
    const prepared: ImplementPrepareDto = {
      outcome: "ready",
      workingBranch:
        typeof raw.workingBranch === "string" && raw.workingBranch
          ? new BranchName(raw.workingBranch)
          : null,
      baseBranch:
        typeof raw.baseBranch === "string" && raw.baseBranch
          ? new BranchName(raw.baseBranch)
          : null,
      isProjectBranch: Boolean(raw.isProjectBranch),
      lockKey: String(raw.lockKey ?? ""),
      baseSha:
        typeof raw.baseSha === "string" ? CommitSha.of(raw.baseSha) : null,
      expectedRemote:
        typeof raw.expectedRemote === "string" && raw.expectedRemote
          ? CommitSha.of(raw.expectedRemote)
          : null,
      resume,
      resumeDiff: typeof raw.resumeDiff === "string" ? raw.resumeDiff : "",
      currentIssueBody:
        typeof raw.currentIssueBody === "string"
          ? raw.currentIssueBody
          : issue.body,
      pullRequestNumber:
        typeof raw.pullRequestNumber === "number"
          ? new PullRequestNumber(raw.pullRequestNumber)
          : (resume?.pullRequestNumber ?? null),
      contextJson: JSON.stringify(raw),
    };
    return { context, prepared };
  }
  async loadImplementThinkInput(): Promise<ImplementThinkStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for implement-think.");
    return this.readPreparedBundle(dir);
  }
  async loadImplementApplyInput(): Promise<ImplementApplyStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for implement-apply.");
    const { context, prepared } = this.readPreparedBundle(dir);
    const thinkJobResult = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim();
    if (thinkJobResult && thinkJobResult !== "success") {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: `Think job completed with status "${thinkJobResult}".`,
      };
    }
    const paths = resolveImplementArtifactPaths(dir);
    if (!existsSync(paths.patchPath) || !existsSync(paths.thinkResultPath)) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: "Missing Think patch or result JSON artifact.",
      };
    }
    let rawPatch: unknown,
      rawThinkText = "",
      rawThink: unknown;
    try {
      rawThinkText = readFileSync(paths.thinkResultPath, "utf8");
      rawThink = JSON.parse(rawThinkText);
      rawPatch = JSON.parse(readFileSync(paths.patchPath, "utf8"));
    } catch (err) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason:
          err instanceof Error
            ? err.message
            : "Malformed Think JSON artifacts.",
      };
    }
    const parsedThink = parseThinkResult(rawThink);
    if (!parsedThink.success) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason:
          parsedThink.message ?? "Invalid ThinkResult JSON schema.",
      };
    }
    if (!parsedThink.data) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: "Invalid ThinkResult JSON schema.",
      };
    }
    if (
      typeof rawPatch !== "object" ||
      rawPatch === null ||
      Array.isArray(rawPatch)
    ) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: "Patch artifact must be a JSON object.",
      };
    }
    const p = rawPatch as Record<string, unknown>;
    if (
      typeof p.baseSha !== "string" ||
      typeof p.patch !== "string" ||
      !Array.isArray(p.changedFiles) ||
      !p.changedFiles.every((f) => typeof f === "string") ||
      !Array.isArray(p.modeChanges)
    ) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: "Invalid PatchArtifact JSON structure.",
      };
    }
    const modeChanges: PatchModeChangeDto[] = [];
    for (const entry of p.modeChanges) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof (entry as Record<string, unknown>).path !== "string" ||
        typeof (entry as Record<string, unknown>).oldMode !== "string" ||
        typeof (entry as Record<string, unknown>).newMode !== "string"
      ) {
        return {
          context,
          prepared,
          thought: null,
          thinkFailedReason: "Invalid modeChanges entry in PatchArtifact.",
        };
      }
      const mc = entry as { path: string; oldMode: string; newMode: string };
      modeChanges.push({
        path: mc.path,
        oldMode: mc.oldMode,
        newMode: mc.newMode,
      });
    }
    const rawRev =
      typeof p.revisionSummary === "object" &&
      p.revisionSummary !== null &&
      !Array.isArray(p.revisionSummary)
        ? (p.revisionSummary as { summary?: unknown; replies?: unknown })
        : null;
    const allowedReplyIds = prepared.resume
      ? this.prMergeLogic
          .selectRevisionReplyTargetComments(
            prepared.resume.inlineComments,
            prepared.resume.targetReview.id,
          )
          .map((c) => c.id)
      : [];
    return {
      context,
      prepared,
      thought: {
        artifact: {
          baseSha: CommitSha.of(p.baseSha),
          patch: p.patch,
          changedFiles: p.changedFiles as string[],
          modeChanges,
        },
        thinkResult: parsedThink.data,
        resultJson: rawThinkText,
        verifiedChecklistIndices: Array.isArray(p.verifiedChecklistIndices)
          ? p.verifiedChecklistIndices.filter(
              (n): n is number => Number.isInteger(n) && (n as number) >= 0,
            )
          : [],
        unmetRequiredIndices: Array.isArray(p.unmetRequiredIndices)
          ? p.unmetRequiredIndices.filter(
              (n): n is number => Number.isInteger(n) && (n as number) >= 0,
            )
          : [],
        qualityGateErrorMessage:
          typeof p.qualityGateErrorMessage === "string" &&
          p.qualityGateErrorMessage
            ? p.qualityGateErrorMessage
            : null,
        revisionSummary: rawRev
          ? {
              summary: typeof rawRev.summary === "string" ? rawRev.summary : "",
              replies: this.prMergeLogic.sanitizeRevisionReplies(
                rawRev.replies,
                allowedReplyIds,
              ),
            }
          : null,
      },
    };
  }
  private async resolvePrBundle(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    issueKeyPrefix: string,
    opts: {
      readonly requireMergeable?: boolean;
      readonly includeLinkedComments?: boolean;
    } = {},
  ): Promise<{
    pr: PullRequestContextDto;
    prState: ClientItemStateDto;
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
    const raw: ClientPullRequestDto = canUseEventPr
      ? {
          pullRequestNumber: prNum,
          state: toState(evPr.state),
          title: evPr.title ?? "",
          body: evPr.body ?? "",
          headBranch: new BranchName(evPr.head.ref),
          baseBranch: new BranchName(evPr.base.ref),
          labels: extractNames(evPr.labels),
          mergeable: evPr.mergeable ?? null,
          mergeableState: evPr.mergeable_state ?? null,
        }
      : await this.prApi.get(repo, prNum);
    const linkedNum = this.prMergeLogic.extractLinkedIssueNumber(
        raw.body,
        issueKeyPrefix,
      ),
      pr: PullRequestContextDto = {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber: linkedNum,
        headBranch: raw.headBranch,
        baseBranch: raw.baseBranch,
        title: raw.title,
        body: raw.body,
        labels: raw.labels.map((l) => new LabelName(l)),
      };
    if (!linkedNum)
      return {
        pr,
        prState: raw.state,
        mergeable: raw.mergeable,
        mergeableState: raw.mergeableState,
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
      prState: raw.state,
      mergeable: raw.mergeable,
      mergeableState: raw.mergeableState,
      linkedIssue: iss.dto,
      linkedIssueComments,
    };
  }
  async loadEvaluateGateContext(): Promise<EvaluateGateContextDto> {
    const repo = this.repo(),
      ev = this.readEventPayload(),
      config = await this.loadPrStageConfig(repo, ev),
      b = await this.resolvePrBundle(repo, ev, config.issueKeyPrefix);
    return {
      pullRequest: b.pr,
      linkedIssue: b.linkedIssue,
      linkedIssueComments: b.linkedIssueComments,
      config,
    };
  }
  async loadRevisePrContext(): Promise<RevisePrContextDto> {
    const repo = this.repo(),
      ev = this.readEventPayload(),
      config = await this.loadPrStageConfig(repo, ev),
      b = await this.resolvePrBundle(repo, ev, config.issueKeyPrefix),
      prNum = b.pr.pullRequestNumber;
    const [reviews, inlineComments] = await Promise.all([
      this.listTrustedReviews(repo, prNum),
      this.listTrustedReviewComments(repo, prNum),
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
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim() || undefined,
    };
  }
  private parseThinkAndPatchArtifacts(
    patchPath: string,
    thinkResultPath: string,
  ):
    | {
        readonly ok: true;
        readonly artifact: PatchArtifactDto;
        readonly thinkResult: ThinkResultDto;
        readonly rawPatchRecord: Record<string, unknown>;
      }
    | { readonly ok: false; readonly reason: string } {
    if (!existsSync(patchPath) || !existsSync(thinkResultPath)) {
      return {
        ok: false,
        reason: "Missing Think patch or result JSON artifact.",
      };
    }
    let rawThink: unknown, rawPatch: unknown;
    try {
      rawThink = JSON.parse(readFileSync(thinkResultPath, "utf8"));
      rawPatch = JSON.parse(readFileSync(patchPath, "utf8"));
    } catch (err) {
      return {
        ok: false,
        reason:
          err instanceof Error
            ? err.message
            : "Malformed Think JSON artifacts.",
      };
    }
    const parsedThink = parseThinkResult(rawThink);
    if (!parsedThink.success) {
      return {
        ok: false,
        reason: parsedThink.message ?? "Invalid ThinkResult JSON schema.",
      };
    }
    if (!parsedThink.data) {
      return { ok: false, reason: "Invalid ThinkResult JSON schema." };
    }
    if (
      typeof rawPatch !== "object" ||
      rawPatch === null ||
      Array.isArray(rawPatch)
    ) {
      return { ok: false, reason: "Patch artifact must be a JSON object." };
    }
    const p = rawPatch as Record<string, unknown>;
    if (
      typeof p.baseSha !== "string" ||
      typeof p.patch !== "string" ||
      !Array.isArray(p.changedFiles) ||
      !p.changedFiles.every((f) => typeof f === "string") ||
      !Array.isArray(p.modeChanges)
    ) {
      return { ok: false, reason: "Invalid PatchArtifact JSON structure." };
    }
    const modeChanges: PatchModeChangeDto[] = [];
    for (const entry of p.modeChanges) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof (entry as Record<string, unknown>).path !== "string" ||
        typeof (entry as Record<string, unknown>).oldMode !== "string" ||
        typeof (entry as Record<string, unknown>).newMode !== "string"
      ) {
        return {
          ok: false,
          reason: "Invalid modeChanges entry in PatchArtifact.",
        };
      }
      const mc = entry as { path: string; oldMode: string; newMode: string };
      modeChanges.push({
        path: mc.path,
        oldMode: mc.oldMode,
        newMode: mc.newMode,
      });
    }
    return {
      ok: true,
      artifact: {
        baseSha: CommitSha.of(p.baseSha),
        patch: p.patch,
        changedFiles: p.changedFiles as string[],
        modeChanges,
      },
      thinkResult: parsedThink.data,
      rawPatchRecord: p,
    };
  }
  private readRevisePrBundle(artifactDir: string): RevisePrThinkStageInputDto {
    const paths = resolveRevisePrArtifactPaths(artifactDir);
    if (!existsSync(paths.contextPath))
      throw new Error(
        `Missing revise-pr context artifact: ${paths.contextPath}`,
      );
    const raw = JSON.parse(readFileSync(paths.contextPath, "utf8")) as Record<
      string,
      unknown
    >;
    const repo = new RepositorySlug(
        String(raw.repository || this.repo().getValue()),
      ),
      prNum = new PullRequestNumber(Number(raw.prNumber)),
      config = this.configLogic.normalizeConfig(
        (raw.config ?? {}) as Readonly<Record<string, unknown>>,
      ),
      prBody = typeof raw.prBody === "string" ? raw.prBody : "",
      rawLinked = raw.linkedIssue as {
        issueNumber?: number;
        state?: string;
        title?: string;
        body?: string;
        labels?: readonly string[];
      } | null,
      linkedIssue =
        rawLinked && typeof rawLinked.issueNumber === "number"
          ? this.toIssueDto(repo, {
              number: rawLinked.issueNumber,
              title: rawLinked.title ?? "",
              body: rawLinked.body ?? "",
              state: rawLinked.state ?? "open",
              labels: Array.isArray(rawLinked.labels) ? rawLinked.labels : [],
            })
          : null,
      author = raw.commitAuthor as { name?: string; email?: string } | null;
    const context: RevisePrContextDto = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber:
          linkedIssue?.issueNumber ??
          this.prMergeLogic.extractLinkedIssueNumber(
            prBody,
            config.issueKeyPrefix,
          ),
        headBranch: new BranchName(String(raw.headRef ?? "")),
        baseBranch: new BranchName(String(raw.baseRef ?? "main")),
        title: typeof raw.prTitle === "string" ? raw.prTitle : "",
        body: prBody,
        labels: Array.isArray(raw.prLabels)
          ? raw.prLabels
              .filter((l): l is string => typeof l === "string")
              .map((l) => new LabelName(l))
          : [],
      },
      prState: toState(typeof raw.prState === "string" ? raw.prState : "open"),
      linkedIssue,
      linkedIssueComments: Array.isArray(raw.linkedIssueComments)
        ? (raw.linkedIssueComments as IssueCommentInputDto[])
        : [],
      config,
      reviews: Array.isArray(raw.reviews)
        ? (raw.reviews as RevisePrContextDto["reviews"])
        : [],
      inlineComments: Array.isArray(raw.inlineComments)
        ? (raw.inlineComments as RevisePrContextDto["inlineComments"])
        : [],
      targetReviewId:
        typeof raw.targetReviewId === "number" ? raw.targetReviewId : null,
      commitAuthor:
        author &&
        typeof author.name === "string" &&
        typeof author.email === "string"
          ? { name: author.name, email: author.email }
          : undefined,
      runUrl:
        typeof raw.runUrl === "string" && raw.runUrl
          ? raw.runUrl
          : this.runUrl(repo),
      artifactDir,
    };
    const prepared: RevisePrPrepareDto = {
      outcome: "ready",
      iteration: Number(raw.iteration ?? 1),
      maxIterations: Number(raw.maxIterations ?? 3),
      feedbackMarkdown:
        typeof raw.feedbackMarkdown === "string" ? raw.feedbackMarkdown : "",
      expectedRemote:
        typeof raw.headSha === "string" && raw.headSha
          ? CommitSha.of(raw.headSha)
          : null,
      contextJson: JSON.stringify(raw),
    };
    return { context, prepared };
  }
  async loadRevisePrThinkInput(): Promise<RevisePrThinkStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for revise-pr-think.");
    return this.readRevisePrBundle(dir);
  }
  async loadRevisePrApplyInput(): Promise<RevisePrApplyStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for revise-pr-apply.");
    const { context, prepared } = this.readRevisePrBundle(dir);
    const thinkJobResult = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim();
    if (thinkJobResult && thinkJobResult !== "success") {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: `Think job completed with status "${thinkJobResult}".`,
      };
    }
    const paths = resolveRevisePrArtifactPaths(dir);
    const parsed = this.parseThinkAndPatchArtifacts(
      paths.patchPath,
      paths.thinkResultPath,
    );
    if (!parsed.ok) {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: parsed.reason,
      };
    }
    const p = parsed.rawPatchRecord,
      rawRev =
        typeof p.revisionSummary === "object" &&
        p.revisionSummary !== null &&
        !Array.isArray(p.revisionSummary)
          ? (p.revisionSummary as { summary?: unknown; replies?: unknown })
          : null,
      targetRev =
        (context.targetReviewId
          ? context.reviews.find((r) => r.id === context.targetReviewId)
          : undefined) ??
        context.reviews
          .filter(
            (r) =>
              String(r.state ?? "").toUpperCase() === "CHANGES_REQUESTED" &&
              !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
          )
          .at(-1),
      allowedReplyIds = this.prMergeLogic
        .selectRevisionReplyTargetComments(
          context.inlineComments,
          targetRev?.id ?? context.targetReviewId,
        )
        .map((c) => c.id),
      revisionSummary: RevisePrRevisionSummaryDto | null = rawRev
        ? {
            summary: typeof rawRev.summary === "string" ? rawRev.summary : "",
            replies: this.prMergeLogic.sanitizeRevisionReplies(
              rawRev.replies,
              allowedReplyIds,
            ),
          }
        : null;
    return {
      context: {
        ...context,
        revisionSummary,
        thinkResult: parsed.thinkResult,
      },
      prepared,
      patch: parsed.artifact,
    };
  }
  async loadPromoteReleaseContext(): Promise<PromoteReleaseContextDto> {
    const repo = this.repo(),
      ev = this.readEventPayload(),
      config = await this.loadPrStageConfig(repo, ev),
      [b, defaultBranch] = await Promise.all([
        this.resolvePrBundle(repo, ev, config.issueKeyPrefix, {
          requireMergeable: true,
          includeLinkedComments: false,
        }),
        this.resolveDefaultBranch(repo, ev),
      ]),
      rawAuthFlag = (
        this.env.STAGE_CONFLICT_AI_ENABLED ??
        this.env.STAGE_HAS_ANTHROPIC_AUTH ??
        ""
      ).trim();
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      config,
      defaultBranch,
      mergeable: b.mergeable,
      mergeableState: b.mergeableState,
      hasAnthropicAuth:
        rawAuthFlag === "true"
          ? true
          : rawAuthFlag === "false"
            ? false
            : undefined,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim() || undefined,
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
  private readPromoteReleaseBundle(
    artifactDir: string,
    attachParentLoader: boolean,
  ): PromoteReleaseThinkStageInputDto {
    const paths = resolvePromoteReleaseArtifactPaths(artifactDir);
    if (!existsSync(paths.contextPath))
      throw new Error(
        `Missing promote-release context artifact: ${paths.contextPath}`,
      );
    const raw = JSON.parse(readFileSync(paths.contextPath, "utf8")) as Record<
      string,
      unknown
    >;
    const repo = new RepositorySlug(
        String(raw.repository || this.repo().getValue()),
      ),
      prNum = new PullRequestNumber(Number(raw.prNumber)),
      config = this.configLogic.normalizeConfig(
        (raw.config ?? {}) as Readonly<Record<string, unknown>>,
      ),
      defaultBranch = new BranchName(String(raw.defaultBranch || "main")),
      prBody = typeof raw.prBody === "string" ? raw.prBody : "",
      rawLinked = raw.linkedIssue as {
        issueNumber?: number;
        state?: string;
        title?: string;
        body?: string;
        labels?: readonly string[];
      } | null,
      linkedIssue =
        rawLinked && typeof rawLinked.issueNumber === "number"
          ? this.toIssueDto(repo, {
              number: rawLinked.issueNumber,
              title: rawLinked.title ?? "",
              body: rawLinked.body ?? "",
              state: rawLinked.state ?? "open",
              labels: Array.isArray(rawLinked.labels) ? rawLinked.labels : [],
            })
          : null,
      author = raw.commitAuthor as { name?: string; email?: string } | null;
    const context: PromoteReleaseContextDto = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber:
          linkedIssue?.issueNumber ??
          this.prMergeLogic.extractLinkedIssueNumber(
            prBody,
            config.issueKeyPrefix,
          ),
        headBranch: new BranchName(String(raw.headRef ?? "")),
        baseBranch: new BranchName(String(raw.baseRef ?? "main")),
        title: typeof raw.prTitle === "string" ? raw.prTitle : "",
        body: prBody,
        labels: Array.isArray(raw.prLabels)
          ? raw.prLabels
              .filter((l): l is string => typeof l === "string")
              .map((l) => new LabelName(l))
          : [],
      },
      prState: toState(typeof raw.prState === "string" ? raw.prState : "open"),
      linkedIssue,
      config,
      defaultBranch,
      mergeable: typeof raw.mergeable === "boolean" ? raw.mergeable : null,
      mergeableState:
        typeof raw.mergeableState === "string" ? raw.mergeableState : null,
      commitAuthor:
        author &&
        typeof author.name === "string" &&
        typeof author.email === "string"
          ? { name: author.name, email: author.email }
          : undefined,
      runUrl:
        typeof raw.runUrl === "string" && raw.runUrl
          ? raw.runUrl
          : this.runUrl(repo),
      artifactDir,
      loadParentAdvanceContext: attachParentLoader
        ? () =>
            linkedIssue
              ? this.buildParentAdvanceContext(
                  repo,
                  config,
                  linkedIssue.issueNumber,
                  defaultBranch,
                )
              : Promise.resolve(null)
        : undefined,
    };
    const prepared: PromoteReleasePrepareDto = {
      outcome: "ready",
      directMergeError:
        typeof raw.directMergeError === "string" ? raw.directMergeError : "",
      rebaseClean: Boolean(raw.rebaseClean),
      conflictedFiles: Array.isArray(raw.conflictedFiles)
        ? raw.conflictedFiles.filter((f): f is string => typeof f === "string")
        : [],
      baseSha:
        typeof raw.baseSha === "string" && raw.baseSha
          ? CommitSha.of(raw.baseSha)
          : null,
      expectedRemote:
        typeof raw.headSha === "string" && raw.headSha
          ? CommitSha.of(raw.headSha)
          : null,
      result: null,
      contextJson: JSON.stringify(raw),
    };
    return { context, prepared };
  }
  async loadPromoteReleaseThinkInput(): Promise<PromoteReleaseThinkStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error(
        "STAGE_ARTIFACT_DIR is required for promote-release-think.",
      );
    return this.readPromoteReleaseBundle(dir, false);
  }
  async loadPromoteReleaseApplyInput(): Promise<PromoteReleaseApplyStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error(
        "STAGE_ARTIFACT_DIR is required for promote-release-apply.",
      );
    const { context, prepared } = this.readPromoteReleaseBundle(dir, true);
    const thinkJobResult = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim();
    if (thinkJobResult && thinkJobResult !== "success") {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: `Think job completed with status "${thinkJobResult}".`,
      };
    }
    const paths = resolvePromoteReleaseArtifactPaths(dir);
    const parsed = this.parseThinkAndPatchArtifacts(
      paths.patchPath,
      paths.thinkResultPath,
    );
    if (!parsed.ok) {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: parsed.reason,
      };
    }
    return {
      context: { ...context, thinkResult: parsed.thinkResult },
      prepared,
      patch: parsed.artifact,
    };
  }
  async loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      ai = config.aiLabel.getValue(),
      discoverOnly = this.env.STAGE_DISCOVER_ONLY === "true",
      releaseTargets: ReleaseTargetInputDto[] = [];
    if (!discoverOnly) {
      const relRaw = await this.issueApi.listByLabels(repo, {
        state: "open",
        labels: [LABEL_STATUS_RELEASE, ai],
        limit: RELEASE_ISSUES_QUERY_LIMIT,
      });
      let nums = relRaw.map((i) => i.issueNumber);
      if (nums.length === 0) {
        const commitMsg =
            ev?.head_commit?.message ||
            this.shell.capture("git log -1 --pretty=%B"),
          m = commitMsg.match(
            config.issueKeyPrefix
              ? new RegExp(`\\b${config.issueKeyPrefix}-(\\d+)\\b`, "i")
              : /#(\d+)/,
          );
        if (m) {
          try {
            const cand = await this.fetchIssue(
              repo,
              new IssueNumber(Number(m[1])),
            );
            if (
              !cand.raw.isPullRequest &&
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
      sshDeploy = {
        host: this.env.DEPLOY_SSH_HOST,
        user: this.env.DEPLOY_SSH_USER || "ubuntu",
        privateKey: this.env.DEPLOY_SSH_KEY,
        knownHosts: this.env.DEPLOY_SSH_KNOWN_HOSTS?.trim() || undefined,
        command: this.env.DEPLOY_SSH_COMMAND,
      };
    }
    const [backlog, recent] = await Promise.all([
      this.issueApi.listByLabels(repo, {
        state: "open",
        labels: [LABEL_STATUS_BACKLOG, ai],
        limit: AI_BACKLOG_ISSUES_QUERY_LIMIT,
      }),
      this.issueApi.listByLabels(repo, {
        state: "all",
        limit: RECENT_ISSUES_DISCOVERY_LIMIT,
      }),
    ]);
    return {
      repository: repo,
      config,
      discoverOnly,
      releaseTargets,
      openAiBacklogCount: backlog.length,
      recentIssueTitles: recent.map((i) => i.title ?? "").filter(Boolean),
      sshDeploy,
      runUrl: this.runUrl(repo),
      loadParentAdvanceContext: (n) =>
        this.buildParentAdvanceContext(repo, config, n, undefined, ev),
    };
  }
}
