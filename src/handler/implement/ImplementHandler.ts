import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_JUDGE,
  CLAUDE_TOOLS_NONE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  resolveImplementArtifactPaths,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  type BranchName,
  KanbanStatus,
  stringifyWithVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IProjectLogic } from "../../logic/interfaces/IProjectLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
  IImplementThinkHandler,
  ImplementContextDto,
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementThinkOutputDto,
} from "../interfaces/IImplementHandler.ts";
import { ImplementThinkHandler } from "./ImplementThinkHandler.ts";
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

type AcceptanceJson = {
  verified_indices?: number[];
  unmet_required_indices?: number[];
  summary?: string;
};
type SummaryJson = { summary?: string; replies?: unknown };

const QUALITY_GATE_DETAIL_MAX_CHARS = 3000;

/** 品質ゲート失敗の内容を末尾優先で切り詰め、コードフェンスを壊さないブロックに整形する。 */
const formatQualityGateFailure = (
  err: unknown,
): { block: string; truncated: boolean } => {
  const raw = err instanceof Error ? err.message : String(err),
    truncated = raw.length > QUALITY_GATE_DETAIL_MAX_CHARS,
    text = truncated ? raw.slice(-QUALITY_GATE_DETAIL_MAX_CHARS) : raw,
    longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length)),
    fence = "`".repeat(Math.max(3, longestRun + 1));
  return { block: `${fence}text\n${text}\n${fence}`, truncated };
};

@injectable()
export class ImplementHandler implements IImplementHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.ProjectLogic) private readonly projectLogic: IProjectLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.ImplementThinkHandler)
    @optional()
    private readonly thinkDelegate?: IImplementThinkHandler,
    @inject(DI_TYPES.ImplementApplyHandler)
    @optional()
    private readonly applyDelegate?: IImplementApplyHandler,
    @inject(DI_TYPES.VersionLogic)
    @optional()
    private readonly versionLogic?: IVersionLogic,
  ) {}

  /** 親 Project を持たない単体 Issue の base を feature/tag-<x.y.z> へ解決する。 */
  private async resolveStandaloneBase(
    ctx: ImplementContextDto,
    baseDec: { baseBranch: BranchName; isProjectBranch: boolean },
  ): Promise<BranchName> {
    if (baseDec.isProjectBranch) return baseDec.baseBranch;
    const tag = await resolveTagBaseBranch({
      versionLogic: this.versionLogic,
      prPresenter: this.prPresenter,
      repository: ctx.issue.repository,
      labels: ctx.issue.labels,
      defaultBranch: ctx.defaultBranch,
      tagPattern: ctx.config.branches.tag,
    });
    return tag?.baseBranch ?? baseDec.baseBranch;
  }

  async prepare(
    ctx: ImplementContextDto,
  ): Promise<LogicResult<ImplementPrepareDto>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber,
      lockKey = `implement:${repo.getValue()}#${num.getValue()}`;
    const emptyPrep = (
      outcome: "skipped" | "escalated_wait",
    ): LogicResult<ImplementPrepareDto> =>
      ok(ErrorCode.Success, {
        outcome,
        workingBranch: null,
        baseBranch: null,
        isProjectBranch: false,
        lockKey,
        baseSha: null,
        expectedRemote: null,
        resume: null,
        resumeDiff: "",
        currentIssueBody: issue.body.getValue(),
        pullRequestNumber: null,
        contextJson: "{}",
      });
    const gate1 = this.riskLogic.evaluateGate1({
      labels: issue.labels,
      aiLabel: config.aiLabel,
      guardrails: config.guardrails,
      locale,
    });
    if (!gate1.eligible && gate1.skipWithoutEscalation)
      return emptyPrep("skipped");
    if (!gate1.eligible) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
        status: gate1.nextStatusOnReject ?? KanbanStatus.Wait,
      });
      await this.issuePresenter.postWaitComment(
        repo,
        num,
        gate1.reason,
        locale,
        WaitReasonCategory.GateRejected,
      );
      return emptyPrep("escalated_wait");
    }
    const baseDec = this.projectLogic.resolveImplementationBaseBranch({
        defaultBranch: ctx.defaultBranch,
        parentIssueNumber: ctx.parentIssueNumber,
        parentLabels: ctx.parentLabels,
        parentEvents: ctx.parentEvents,
        projectBranchExists: ctx.projectBranchExists,
        projectBranchPattern: config.branches.projectBase,
      }),
      workingBranch = this.projectLogic.buildIssueWorkingBranch({
        issueNumber: num,
        hasParentProject: baseDec.isProjectBranch,
        branches: config.branches,
      });
    await this.kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber: num,
      status: KanbanStatus.InProgress,
    });
    let baseBranch = baseDec.baseBranch;
    try {
      baseBranch = await this.resolveStandaloneBase(ctx, baseDec);
      const baseVal = baseBranch.getValue(),
        workVal = workingBranch.getValue(),
        resume = ctx.detectReviewResume
          ? await ctx.detectReviewResume(workingBranch).catch(() => null)
          : null;
      let resumeDiff = "";
      if (resume) {
        await this.prPresenter
          .clearAutoReleaseGateLabels(repo, resume.pullRequestNumber)
          .catch(() => {});
        this.git.checkoutBranch(baseVal, workVal, "work", { cwd: ctx.cwd });
        resumeDiff = this.git.diffAgainst(baseVal, 35_000, { cwd: ctx.cwd });
      } else {
        this.git.checkoutBranch(baseVal, workVal, "base", { cwd: ctx.cwd });
      }
      const baseSha = this.git.headSha({ cwd: ctx.cwd }),
        expectedRemote = resume
          ? baseSha
          : (this.git.remoteBranchSha?.(workVal, { cwd: ctx.cwd }) ?? null),
        currentIssueBody = ctx.reloadIssueBody
          ? await ctx.reloadIssueBody()
          : issue.body.getValue(),
        contextJson = stringifyWithVo({
          lockKey,
          repository: repo.getValue(),
          issueNumber: num.getValue(),
          baseBranch: baseVal,
          workingBranch: workVal,
          isProjectBranch: baseDec.isProjectBranch,
          baseSha: baseSha.getValue(),
          expectedRemote: expectedRemote?.getValue() ?? null,
          pullRequestNumber: resume?.pullRequestNumber.getValue() ?? null,
          currentIssueBody,
          resumeDiff,
          resume: resume
            ? {
                pullRequestNumber: resume.pullRequestNumber.getValue(),
                targetReview: resume.targetReview,
                inlineComments: resume.inlineComments,
                reviewFeedbackMarkdown: resume.reviewFeedbackMarkdown,
                iteration: resume.iteration,
              }
            : null,
          issue: {
            state: issue.state.getValue(),
            title: issue.title.getValue(),
            body: issue.body.getValue(),
            labels: issue.labels.map((l) => l.getValue()),
          },
          config,
          defaultBranch: ctx.defaultBranch.getValue(),
          parentIssueNumber: ctx.parentIssueNumber?.getValue() ?? null,
          issueComments: ctx.issueComments ?? [],
          commitAuthor: ctx.commitAuthor ?? null,
          runUrl: ctx.runUrl ?? null,
        });
      if (ctx.artifactDir) {
        mkdirSync(ctx.artifactDir, { recursive: true });
        writeFileSync(
          resolveImplementArtifactPaths(ctx.artifactDir).contextPath,
          contextJson,
          "utf8",
        );
      }
      return ok(ErrorCode.Success, {
        outcome: "ready",
        workingBranch,
        baseBranch,
        isProjectBranch: baseDec.isProjectBranch,
        lockKey,
        baseSha,
        expectedRemote,
        resume,
        resumeDiff,
        currentIssueBody,
        pullRequestNumber: resume?.pullRequestNumber ?? null,
        contextJson,
      });
    } catch (err) {
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: num,
          status: KanbanStatus.Wait,
        })
        .catch(() => {});
      await this.issuePresenter
        .postWaitComment(
          repo,
          num,
          m.implementErrorWaitReason(m.runLogSuffix(ctx.runUrl)),
          locale,
          WaitReasonCategory.ExecutionError,
        )
        .catch(() => {});
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async think(
    ctx: ImplementContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>> {
    const delegate =
      this.thinkDelegate ??
      new ImplementThinkHandler(
        this.configLogic,
        this.kanbanLogic,
        this.prMergeLogic,
        this.claudeRepo,
        this.issuePresenter,
        this.shell,
        this.git,
      );
    return delegate.think(ctx, prepared);
  }

  async apply(
    ctx: ImplementContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (!this.applyDelegate)
      return fail(
        ErrorCode.InternalError,
        "IImplementApplyHandler is not bound in this container.",
      );
    return this.applyDelegate.apply(ctx, prepared, thought);
  }

  async failThink(
    ctx: ImplementContextDto,
    prepared: ImplementPrepareDto,
    reason: string,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (!this.applyDelegate?.failThink)
      return fail(
        ErrorCode.InternalError,
        "IImplementApplyHandler is not bound in this container.",
      );
    return this.applyDelegate.failThink(ctx, prepared, reason);
  }

  async handle(
    ctx: ImplementContextDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (this.applyDelegate) {
      const probe = this.git.headSha({ cwd: ctx.cwd });
      if (probe.isValid()) {
        const prep = await this.prepare(ctx);
        if (!prep.success) return prep;
        if (!prep.data)
          return fail(ErrorCode.InternalError, "Prepare stage returned empty.");
        if (prep.data.outcome !== "ready")
          return ok(ErrorCode.Success, {
            outcome: prep.data.outcome,
            pullRequestNumber: null,
            workingBranch: null,
            baseBranch: null,
          });
        const thought = await this.think(ctx, prep.data);
        if (!thought.success || !thought.data) {
          const loc = ctx.config.locale.getValue(),
            m = getMessages(loc);
          await this.kanbanPresenter
            .syncIssueLabels({
              repository: ctx.issue.repository,
              issueNumber: ctx.issue.issueNumber,
              status: KanbanStatus.Wait,
            })
            .catch(() => {});
          await this.issuePresenter
            .postWaitComment(
              ctx.issue.repository,
              ctx.issue.issueNumber,
              m.implementErrorWaitReason(m.runLogSuffix(ctx.runUrl)),
              loc,
              WaitReasonCategory.ExecutionError,
            )
            .catch(() => {});
          return !thought.success
            ? thought
            : fail(ErrorCode.InternalError, "Think stage returned empty.");
        }
        this.shell.run("git reset --hard HEAD && git clean -fd", {
          cwd: ctx.cwd,
        });
        return this.apply(ctx, prep.data, thought.data);
      }
    }
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber;
    const gate1 = this.riskLogic.evaluateGate1({
      labels: issue.labels,
      aiLabel: config.aiLabel,
      guardrails: config.guardrails,
      locale,
    });
    if (!gate1.eligible && gate1.skipWithoutEscalation)
      return ok(ErrorCode.Success, {
        outcome: "skipped",
        pullRequestNumber: null,
        workingBranch: null,
        baseBranch: null,
      });
    if (!gate1.eligible) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
        status: gate1.nextStatusOnReject ?? KanbanStatus.Wait,
      });
      await this.issuePresenter.postWaitComment(
        repo,
        num,
        gate1.reason,
        locale,
        WaitReasonCategory.GateRejected,
      );
      return ok(ErrorCode.Success, {
        outcome: "escalated_wait",
        pullRequestNumber: null,
        workingBranch: null,
        baseBranch: null,
      });
    }
    const baseDec = this.projectLogic.resolveImplementationBaseBranch({
      defaultBranch: ctx.defaultBranch,
      parentIssueNumber: ctx.parentIssueNumber,
      parentLabels: ctx.parentLabels,
      parentEvents: ctx.parentEvents,
      projectBranchExists: ctx.projectBranchExists,
      projectBranchPattern: config.branches.projectBase,
    });
    const workingBranch = this.projectLogic.buildIssueWorkingBranch({
      issueNumber: num,
      hasParentProject: baseDec.isProjectBranch,
      branches: config.branches,
    });
    await this.kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber: num,
      status: KanbanStatus.InProgress,
    });
    let createdPrNumber: number | null = null;
    let qualityGateDetail: { block: string; truncated: boolean } | null = null;
    let baseBranch = baseDec.baseBranch;
    try {
      baseBranch = await this.resolveStandaloneBase(ctx, baseDec);
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd: ctx.cwd },
      );
      const baseVal = baseBranch.getValue(),
        workVal = workingBranch.getValue();
      const resume = ctx.detectReviewResume
        ? await ctx.detectReviewResume(workingBranch).catch(() => null)
        : null;
      let resumeDiff = "";
      if (resume) {
        await this.prPresenter
          .clearAutoReleaseGateLabels(repo, resume.pullRequestNumber)
          .catch(() => {});
        this.git.checkoutBranch(baseVal, workVal, "work", { cwd: ctx.cwd });
        resumeDiff = this.git.diffAgainst(baseVal, 35_000, { cwd: ctx.cwd });
      } else
        this.git.checkoutBranch(baseVal, workVal, "base", { cwd: ctx.cwd });
      const humanComments = this.kanbanLogic.formatHumanIssueComments(
        ctx.issueComments ?? [],
        undefined,
        locale,
      );
      const reviewSection = resume
        ? m.implementResumeReviewSection(
            resume.pullRequestNumber.getValue(),
            resume.reviewFeedbackMarkdown || m.noFeedbackBody,
            resumeDiff || m.noDiff,
          )
        : "";
      await this.claudeRepo.runAgent({
        promptFileName: "implementer.md",
        allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
        maxTurns: CLAUDE_MAX_TURNS.IMPLEMENTER,
        model:
          config.anthropic?.models?.implementer?.getValue() ??
          CLAUDE_DEFAULT_MODELS.implementer,
        effort: config.anthropic?.efforts?.implementer?.getValue(),
        maxBudgetUsd: config.anthropic?.maxBudgetUsd
          ? (config.anthropic.maxBudgetUsd.implementer?.getValue() ?? null)
          : undefined,
        oidcConfig: config.anthropic?.oidc?.toPlain(),
        cwd: ctx.cwd,
        variables: {
          ISSUE_NUMBER: num.getValue(),
          ISSUE_TITLE: issue.title.getValue(),
          ISSUE_BODY: issue.body.getValue(),
          HUMAN_COMMENTS: humanComments,
          REVIEW_FEEDBACK_SECTION: reviewSection,
          REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
          CMD_LINT: config.commands.lint.getValue(),
          CMD_TYPECHECK: config.commands.typecheck.getValue(),
          CMD_BUILD: config.commands.build.getValue(),
          CMD_TEST: config.commands.test.getValue(),
          OUTPUT_LANGUAGE: config.language.getValue(),
        },
      });
      // 品質ゲート失敗でも、変更があれば PR を作成・更新したうえで Wait にする。
      let qualityGateError: unknown = null;
      try {
        this.shell.runQualityGates(config.commands, {
          restoreFormatterChanges: true,
          cwd: ctx.cwd,
        });
      } catch (gateErr) {
        qualityGateError = gateErr;
      }
      if (!this.git.hasUncommittedChanges({ cwd: ctx.cwd }))
        throw new Error("No code changes were produced by Claude Code.");
      const author = ctx.commitAuthor ?? {
          name: "toheros-bot",
          email: "toheros-bot@users.noreply.github.com",
        },
        msg = resume
          ? `fix: address review feedback on #${resume.pullRequestNumber.getValue()} (resumed from Wait)`
          : `feat: implement #${num.getValue()} (${issue.title.getValue()})`;
      this.shell.run(
        `git config user.name ${shellQuote(author.name)} && git config user.email ${shellQuote(author.email)} && git add -A && git commit -m ${shellQuote(msg)}`,
        { cwd: ctx.cwd },
      );
      // 受け入れ条件の検証は Push・PR 作成・AI ラベル付与より前に行う。
      // 未達のまま Push / PR 作成すると並列起動する review-gate が InReview で上書きし得るため。
      const currentBody = ctx.reloadIssueBody
        ? await ctx.reloadIssueBody()
        : issue.body.getValue();
      let workingBody = currentBody;
      const unchecked =
        this.issuePresenter.extractUncheckedChecklist(workingBody);
      if (unchecked.length > 0 && qualityGateError === null) {
        const check = await this.claudeRepo.runJson<AcceptanceJson>({
          promptFileName: "acceptance-checker.md",
          allowedTools: CLAUDE_TOOLS_JUDGE,
          maxTurns: CLAUDE_MAX_TURNS.ACCEPTANCE_CHECKER,
          model:
            config.anthropic?.models?.acceptanceChecker?.getValue() ??
            CLAUDE_DEFAULT_MODELS.acceptanceChecker,
          effort: config.anthropic?.efforts?.acceptanceChecker?.getValue(),
          maxBudgetUsd: config.anthropic?.maxBudgetUsd
            ? (config.anthropic.maxBudgetUsd.acceptanceChecker?.getValue() ??
              null)
            : undefined,
          oidcConfig: config.anthropic?.oidc?.toPlain(),
          cwd: ctx.cwd,
          variables: {
            ISSUE_NUMBER: num.getValue(),
            ISSUE_TITLE: issue.title.getValue(),
            ISSUE_BODY: workingBody,
            HUMAN_COMMENTS: humanComments,
            CHECKLIST_ITEMS_JSON: JSON.stringify(unchecked),
            QUALITY_GATES_STATUS: m.allQualityGatesPassed,
            IMPLEMENTED_DIFF: this.git.diffAgainst(baseVal, 35_000, {
              cwd: ctx.cwd,
            }),
            OUTPUT_LANGUAGE: config.language.getValue(),
          },
        });
        workingBody = this.issuePresenter.applyVerifiedChecklist(
          workingBody,
          Array.isArray(check.verified_indices)
            ? check.verified_indices.filter(Number.isInteger)
            : [],
        );
        const unmet = Array.isArray(check.unmet_required_indices)
          ? check.unmet_required_indices.filter(Number.isInteger)
          : [];
        if (unmet.length > 0) {
          if (workingBody !== currentBody)
            await this.issuePresenter.updateIssueBody(repo, num, workingBody);
          throw new Error(
            `Unmet required acceptance criteria indices: [${unmet.join(", ")}]`,
          );
        }
      }
      // 保護領域（.github/** 等）への変更は push 前に拒否する。push 後に検出しても、
      // 改ざんされたワークフロー定義が pull_request イベントでシークレット付きで実行されてしまうため。
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        this.git.changedFiles(baseVal, { cwd: ctx.cwd }).join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
        );
      this.prPresenter.pushBranch(workingBranch, {
        forceWithLease: true,
        cwd: ctx.cwd,
      });
      if (resume) {
        const prVal = resume.pullRequestNumber.getValue(),
          sha = this.git.headSha({ cwd: ctx.cwd }).getValue() || "HEAD",
          changedFiles = this.git.changedFilesInLastCommit({ cwd: ctx.cwd });
        const replyTargets =
          this.prMergeLogic.selectRevisionReplyTargetComments(
            resume.inlineComments,
            resume.targetReview.id,
          );
        const sumOut = await this.claudeRepo
          .runJson<SummaryJson>({
            promptFileName: "revision-summarizer.md",
            tools: CLAUDE_TOOLS_NONE,
            maxTurns: CLAUDE_MAX_TURNS_TOOLLESS,
            model:
              config.anthropic?.models?.revisionSummarizer?.getValue() ??
              CLAUDE_DEFAULT_MODELS.revisionSummarizer,
            effort: config.anthropic?.efforts?.revisionSummarizer?.getValue(),
            maxBudgetUsd: config.anthropic?.maxBudgetUsd
              ? (config.anthropic.maxBudgetUsd.revisionSummarizer?.getValue() ??
                null)
              : undefined,
            oidcConfig: config.anthropic?.oidc?.toPlain(),
            cwd: ctx.cwd,
            variables: {
              PR_NUMBER: prVal,
              ITERATION: resume.iteration,
              MAX_ITERATIONS: config.guardrails.maxReviewIterations.getValue(),
              REVIEW_FEEDBACK_MARKDOWN:
                resume.reviewFeedbackMarkdown || m.noFeedbackBody,
              REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
                replyTargets.map((c) => ({
                  id: c.id,
                  path: c.path,
                  line: c.line ?? c.original_line,
                  body: c.body,
                })),
              ),
              REVISION_DIFF: this.git.diffLastCommit(35_000, { cwd: ctx.cwd }),
              OUTPUT_LANGUAGE: config.language.getValue(),
            },
          })
          .catch((): SummaryJson => ({}));
        await this.prPresenter
          .postComment(
            repo,
            resume.pullRequestNumber,
            this.prMergeLogic.buildRevisionSummaryComment({
              reviewerLogin: resume.targetReview.user?.login,
              reviewUrl: resume.targetReview.html_url,
              iteration: resume.iteration,
              maxIterations: config.guardrails.maxReviewIterations.getValue(),
              commitSha: sha,
              summary: typeof sumOut.summary === "string" ? sumOut.summary : "",
              changedFiles,
              resumedFromWait: true,
              locale,
            }),
          )
          .catch(() => {});
        for (const {
          comment_id: id,
          reply,
        } of this.prMergeLogic.sanitizeRevisionReplies(
          sumOut.replies,
          replyTargets.map((c) => c.id),
        ))
          await this.prPresenter
            .replyToReviewComment(
              repo,
              resume.pullRequestNumber,
              replyTargets.find((c) => c.id === id)?.in_reply_to_id ?? id,
              reply,
            )
            .catch(() => {});
      }
      const rendered = this.prPresenter.renderIssuePr({
        issueNumber: num,
        issueTitle: issue.title.getValue(),
        headBranch: workingBranch,
        baseBranch,
        parentProjectIssueNumber: baseDec.isProjectBranch
          ? ctx.parentIssueNumber
          : null,
        template: config.pullRequest.issue,
        repoRoot: ctx.repoRoot,
        locale,
        issueKeyPrefix: config.issueKeyPrefix.getValue(),
      });
      const pr = await this.prPresenter.createOrUpdatePullRequest(repo, {
        headBranch: workingBranch,
        baseBranch,
        title: rendered.title,
        body: rendered.body,
      });
      createdPrNumber = pr.pullRequestNumber.getValue();
      await this.prPresenter.addLabels(repo, pr.pullRequestNumber, [
        config.aiLabel,
      ]);
      // PR 作成後に失敗内容を PR コメントへ残し、例外を投げて catch 側で Wait 同期 + Wait コメント + fail を行う（InReview へは同期しない）。
      if (qualityGateError !== null) {
        qualityGateDetail = formatQualityGateFailure(qualityGateError);
        await this.prPresenter
          .postComment(
            repo,
            pr.pullRequestNumber,
            m.qualityGateFailureDetail(
              qualityGateDetail.block,
              qualityGateDetail.truncated,
            ),
          )
          .catch(() => {});
        throw qualityGateError;
      }
      const reviewers = [
        ...(resume?.targetReview.user?.login
          ? [resume.targetReview.user.login]
          : []),
        ...config.reviewers.map((r) => r.getValue()),
      ].filter(Boolean);
      if (reviewers.length > 0)
        await this.prPresenter.requestReviewers(
          repo,
          pr.pullRequestNumber,
          reviewers,
        );
      const nextBody = this.issuePresenter.upsertPullRequestSection(
        workingBody,
        pr.htmlUrl,
      );
      if (nextBody !== currentBody)
        await this.issuePresenter.updateIssueBody(repo, num, nextBody);
      if (baseDec.isProjectBranch && ctx.parentIssueNumber)
        await this.issuePresenter
          .linkChildPullRequestToParent(
            repo,
            ctx.parentIssueNumber,
            num,
            pr.htmlUrl,
          )
          .catch(() => {});
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
        status: KanbanStatus.InReview,
      });
      return ok(ErrorCode.Success, {
        outcome: "implemented",
        pullRequestNumber: pr.pullRequestNumber,
        workingBranch,
        baseBranch,
        resumedFromWait: Boolean(resume),
      });
    } catch (err) {
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: num,
          status: KanbanStatus.Wait,
        })
        .catch(() => {});
      await this.issuePresenter
        .postWaitComment(
          repo,
          num,
          m.implementErrorWaitReason(m.runLogSuffix(ctx.runUrl)) +
            (createdPrNumber !== null && qualityGateDetail !== null
              ? `\n\nPR: #${createdPrNumber}\n\n${m.qualityGateFailureDetail(
                  qualityGateDetail.block,
                  qualityGateDetail.truncated,
                )}`
              : ""),
          locale,
          WaitReasonCategory.ExecutionError,
        )
        .catch(() => {});
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
