import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { inject, injectable, optional } from "inversify";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  CONFIG_PATH_CANDIDATES,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  LABEL_STATUS_BACKLOG,
  LABEL_STATUS_RELEASE,
  RECENT_ISSUES_DISCOVERY_LIMIT,
  RELEASE_ISSUES_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  ClientEventPayloadDto,
  ClientIssueDto,
  ClientItemStateDto,
  ClientPullRequestDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  IssueContextDto,
  PullRequestContextDto,
} from "../../../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  IssueNumber,
  LabelName,
  PullRequestNumber,
  type RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { AdvanceParentProjectContextDto } from "../../handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { AutoMergeGate3ContextDto } from "../../handler/interfaces/IAutoMergeGate3Handler.ts";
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
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IWorkflowContextLoader } from "../interfaces/IWorkflowContextLoader.ts";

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
/** 未信頼の作成者の Issue 本文・タイトルの代わりにプロンプトへ渡す固定文言。 */
export const UNTRUSTED_ISSUE_PLACEHOLDER = "(未信頼の作成者のため本文を除外)";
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

/** Gate 3 のラベル付与者として許可するリポジトリ権限（OWNER / MEMBER / COLLABORATOR 相当の書き込み権限）。 */
const TRUSTED_COLLABORATOR_PERMISSIONS: readonly string[] = [
  "admin",
  "maintain",
  "write",
];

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
    const explicit = this.env.STAGE_CONFIG_PATH;
    const p = explicit
      ? explicit
      : (CONFIG_PATH_CANDIDATES.find((c) => existsSync(c)) ??
        CONFIG_PATH_CANDIDATES[0]);
    return existsSync(p)
      ? this.configLogic.normalizeConfig(
          this.configLogic.parseConfigJson(readFileSync(p, "utf8"), p),
        )
      : this.configLogic.normalizeConfig({});
  }
  /**
   * PR を対象とするステージ（review-gate / revise-pr / approve-release）用に、
   * PR の head ではなく **ベースブランチ** 上の設定ファイルを読み込む。
   * PR 自身が `.github/toheros.json` を書き換えてガードレール（protectedGlobs・riskMatrix 等）や
   * 品質ゲートのコマンドを改変できないようにするため。新パスが取得できない場合のみ旧パスを試し、
   * どれも取得できない場合は既定値（安全側）を使う。
   */
  private loadConfigFromBaseRef(baseRef: string): AiLoopConfigDto {
    const candidates = (
      this.env.STAGE_CONFIG_PATH
        ? [this.env.STAGE_CONFIG_PATH]
        : CONFIG_PATH_CANDIDATES
    ).map((c) => c.replace(/^\.\//, ""));
    let lastErr: unknown;
    for (const p of candidates) {
      try {
        const raw = this.shell.capture(
          `git fetch --no-tags --quiet origin ${shellQuote(baseRef)} && git show ${shellQuote(`FETCH_HEAD:${p}`)}`,
        );
        return this.configLogic.normalizeConfig(
          this.configLogic.parseConfigJson(raw, `${baseRef}:${p}`),
        );
      } catch (err) {
        lastErr = err;
      }
    }
    console.warn(
      `[config] Could not load ${candidates.join(" / ")} from base branch "${baseRef}" (${lastErr instanceof Error ? lastErr.message : String(lastErr)}); falling back to default configuration.`,
    );
    return this.configLogic.normalizeConfig({});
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
      : { name: "toheros-bot", email: "toheros-bot@users.noreply.github.com" };
  }
  private toIssueDto(
    repo: RepositorySlug,
    raw: {
      number: number;
      title?: string;
      body?: string | null;
      state?: string;
      labels: readonly string[];
      /** 指定時のみ作成者の信頼判定を行い、未信頼なら title / body をプレースホルダーへ置換する。 */
      author?: {
        readonly author_association?: string | null;
        readonly user?: {
          readonly login?: string | null;
          readonly type?: string | null;
        };
      };
    },
    events?: readonly IssueEventInputDto[],
    triggerLabel = "",
  ): IssueContextDto {
    const labels = raw.labels.map((n) => new LabelName(n)),
      risk = this.riskLogic.extractRiskFromLabels(labels);
    const untrusted =
      raw.author !== undefined &&
      this.kanbanLogic.filterTrustedAuthors([raw.author]).length === 0;
    return {
      repository: repo,
      issueNumber: new IssueNumber(raw.number),
      state: toState(raw.state),
      title: new TextVo(
        untrusted ? UNTRUSTED_ISSUE_PLACEHOLDER : (raw.title ?? ""),
      ),
      body: new BodyVo(
        untrusted ? UNTRUSTED_ISSUE_PLACEHOLDER : (raw.body ?? ""),
      ),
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
    screenAuthor = false,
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
          author: screenAuthor ? raw : undefined,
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
            author: ev.issue,
          },
          events,
          triggerLabel,
        ),
      };
    }
    const events = await this.fetchIssueEvents(repo, num),
      { dto, raw } = await this.fetchIssue(
        repo,
        num,
        events,
        triggerLabel,
        true,
      );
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
        config.branches.projectBase.getValue(),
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
      packageManager = this.loadConfig().packageManager.getValue();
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
      reloadParentBody: async () =>
        (await this.fetchIssue(repo, num)).dto.body.getValue(),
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
            config.branches.projectBase.getValue(),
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
      reloadIssueBody: async () =>
        (await this.fetchIssue(repo, num)).dto.body.getValue(),
      detectReviewResume,
    };
  }
  private async resolvePrBundle(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    issueKeyPrefix: TextVo,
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
        issueKeyPrefix.getValue(),
      ),
      pr: PullRequestContextDto = {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber: linkedNum,
        headBranch: raw.headBranch,
        baseBranch: raw.baseBranch,
        title: new TextVo(raw.title),
        body: new BodyVo(raw.body),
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
  /**
   * `auto-merge-gate3` ステージの信頼境界検査。許可する場合は null、拒否する場合は理由を返す。
   * - `labeled` イベントで `auto-release:eligible` が付与された場合のみ許可（それ以外・イベント情報なしは拒否）
   * - ラベル付与者が Bot、またはリポジトリ書き込み権限（OWNER / MEMBER / COLLABORATOR 相当）を持つ場合のみ許可
   * 判定できない場合は常に拒否する（fail closed）。
   */
  async rejectUntrustedLabelTrigger(): Promise<string | null> {
    const ev = this.readEventPayload();
    if (ev?.action !== "labeled" || !ev.label)
      return "Ignored: not a `labeled` event.";
    if (ev.label.name !== LABEL_AUTO_RELEASE_ELIGIBLE)
      return `Ignored label "${ev.label.name ?? "unknown"}" (only \`${LABEL_AUTO_RELEASE_ELIGIBLE}\` triggers Gate 3).`;
    const login = String(ev.sender?.login ?? "").trim();
    if (!login) return "Ignored: label sender is unknown.";
    if (this.kanbanLogic.isBotLogin(login, ev.sender?.type)) return null;
    const permission = await this.prApi.getCollaboratorPermission(
      this.repo(),
      login,
    );
    return TRUSTED_COLLABORATOR_PERMISSIONS.includes(permission)
      ? null
      : `Ignored label by untrusted user "${login}" (permission=${permission}).`;
  }
  async loadAutoMergeGate3Context(): Promise<AutoMergeGate3ContextDto> {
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
      prNum = b.pr.pullRequestNumber,
      [files, ciSucceeded, unresolvedReviewComments] = await Promise.all([
        this.prApi.listChangedFiles(repo, prNum),
        this.prApi.isHeadCiSucceeded(repo, prNum),
        this.prApi.countUnresolvedReviewThreads(repo, prNum),
      ]),
      // 設定ファイル自体は protectedGlobs の内容に関わらず常に保護対象とする。
      protectedChanged = this.prMergeLogic.findProtectedPathChanges(
        files.map((f) => f.filename).join("\n"),
        [...config.guardrails.protectedGlobs, ...CONFIG_PATH_CANDIDATES],
      );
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
      changedFiles: files.length,
      changedLines: files.reduce((s, f) => s + f.additions + f.deletions, 0),
      protectedPathChanged: protectedChanged.length > 0,
      ciSucceeded,
      unresolvedReviewComments,
      isParentProjectPr: this.isProjectIntegrationBranch(
        config.branches.projectBase.getValue(),
        b.pr.headBranch.getValue(),
      ),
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
  /** `branches.projectBase`（例: `feature/base-issue-{{ISSUE_NUMBER}}`）に一致するブランチか。 */
  private isProjectIntegrationBranch(pattern: string, branch: string): boolean {
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      re = new RegExp(
        `^${pattern.split("{{ISSUE_NUMBER}}").map(esc).join("\\d+")}$`,
      );
    return re.test(branch);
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
        const prefix = config.issueKeyPrefix.getValue(),
          commitMsg =
            ev?.head_commit?.message ||
            this.shell.capture("git log -1 --pretty=%B"),
          m = commitMsg.match(
            prefix ? new RegExp(`\\b${prefix}-(\\d+)\\b`, "i") : /#(\d+)/,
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
