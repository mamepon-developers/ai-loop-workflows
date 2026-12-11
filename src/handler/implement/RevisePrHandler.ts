import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_NONE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import type { PatchArtifactDto } from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import { CommitSha, KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IRevisePrHandler,
  RevisePrApplyResultDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
  RevisePrResultDto,
} from "../interfaces/IRevisePrHandler.ts";

type SummaryJson = { summary?: string; replies?: unknown };

@injectable()
export class RevisePrHandler implements IRevisePrHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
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
    @inject(DI_TYPES.GitPublisher)
    @optional()
    private readonly publisher?: IGitPublisher,
  ) {}
  async handle(
    ctx: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale,
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    const dec = this.prMergeLogic.evaluateReviewRevision({
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      reviews: ctx.reviews,
      inlineComments: ctx.inlineComments,
      targetReviewId: ctx.targetReviewId,
      maxReviewIterations: config.guardrails.maxReviewIterations,
      aiLabel: config.aiLabel,
      locale,
    });
    if (!dec.shouldRevise) return this.settleNoRevise(ctx, dec);
    await this.prPresenter.clearAutoReleaseGateLabels(repo, prNum);
    if (linkedIssue)
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        status: KanbanStatus.InProgress,
      });
    try {
      this.shell.setupPackageManager(
        { packageManager: config.packageManager, commands: config.commands },
        { cwd: ctx.cwd },
      );
      const baseRef = pr.baseBranch.getValue(),
        headRef = pr.headBranch.getValue();
      this.git.checkoutBranch(baseRef, headRef, "work", { cwd: ctx.cwd });
      await this.runReviser(ctx, dec);
      this.shell.runQualityGates(config.commands, {
        restoreFormatterChanges: true,
        cwd: ctx.cwd,
      });
      if (!this.git.hasUncommittedChanges({ cwd: ctx.cwd }))
        throw new Error(
          "No code changes were produced to address the review feedback.",
        );
      const author = ctx.commitAuthor ?? {
        name: "ai-loop-bot",
        email: "ai-loop-bot@users.noreply.github.com",
      };
      this.shell.run(
        `git config user.name ${shellQuote(author.name)} && git config user.email ${shellQuote(author.email)} && git add -A && git commit -m ${shellQuote(`fix: address review feedback on #${prNum.getValue()} (round ${dec.iteration}/${dec.maxIterations})`)}`,
        { cwd: ctx.cwd },
      );
      // 保護領域（.github/** 等）への変更は push 前に拒否する。push 後に検出しても、
      // 改ざんされたワークフロー定義が pull_request イベントでシークレット付きで実行されてしまうため。
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        this.git.changedFiles(baseRef, { cwd: ctx.cwd }).join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
        );
      this.prPresenter.pushBranch(pr.headBranch, {
        forceWithLease: true,
        cwd: ctx.cwd,
      });
      await this.publishAfterPush(
        ctx,
        dec.iteration,
        dec.maxIterations,
        dec.feedbackMarkdown,
      );
      return ok(ErrorCode.Success, {
        outcome: "revised",
        iteration: dec.iteration,
      });
    } catch (err) {
      return this.failWithWait(ctx, err);
    }
  }

  private evaluate(ctx: RevisePrContextDto) {
    const { pullRequest: pr, linkedIssue, config } = ctx;
    return this.prMergeLogic.evaluateReviewRevision({
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      reviews: ctx.reviews,
      inlineComments: ctx.inlineComments,
      targetReviewId: ctx.targetReviewId,
      maxReviewIterations: config.guardrails.maxReviewIterations,
      aiLabel: config.aiLabel,
      locale: config.locale,
    });
  }

  private async settleNoRevise(
    ctx: RevisePrContextDto,
    dec: ReturnType<RevisePrHandler["evaluate"]>,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale,
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    if (dec.escalateToWait) {
      await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
      if (linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          status: KanbanStatus.Wait,
        });
        await this.issuePresenter.postWaitComment(
          repo,
          linkedIssue.issueNumber,
          m.reviseHoldWaitReason(prNum.getValue(), dec.reason),
          locale,
        );
      }
      return ok(ErrorCode.Success, {
        outcome: "escalated_wait",
        iteration: dec.iteration,
      });
    }
    return ok(ErrorCode.Success, {
      outcome: "skipped",
      iteration: dec.iteration,
    });
  }

  private async runReviser(
    ctx: RevisePrContextDto,
    dec: { iteration: number; maxIterations: number; feedbackMarkdown: string },
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale,
      m = getMessages(locale),
      prNum = pr.pullRequestNumber,
      baseRef = pr.baseBranch.getValue();
    await this.claudeRepo.runAgent({
      promptFileName: "pr-reviser.md",
      allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
      maxTurns: CLAUDE_MAX_TURNS.PR_REVISER,
      model:
        config.anthropic?.models?.prReviser ?? CLAUDE_DEFAULT_MODELS.prReviser,
      effort: config.anthropic?.efforts?.prReviser,
      maxBudgetUsd: config.anthropic?.maxBudgetUsd?.prReviser,
      oidcConfig: config.anthropic.oidc,
      cwd: ctx.cwd,
      variables: {
        PR_NUMBER: prNum.getValue(),
        ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
        ISSUE_TITLE: linkedIssue?.title || pr.title,
        ISSUE_BODY: linkedIssue?.body || m.noLinkedIssueBody,
        HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
          ctx.linkedIssueComments ?? [],
          undefined,
          locale,
        ),
        ITERATION: dec.iteration,
        MAX_ITERATIONS: dec.maxIterations,
        REVIEW_FEEDBACK_MARKDOWN: dec.feedbackMarkdown,
        CURRENT_PR_DIFF: this.git.diffAgainst(baseRef, 35_000, {
          cwd: ctx.cwd,
        }),
        REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
        CMD_LINT: config.commands.lint,
        CMD_TYPECHECK: config.commands.typecheck,
        CMD_BUILD: config.commands.build,
        CMD_TEST: config.commands.test,
        OUTPUT_LANGUAGE: config.language,
      },
    });
  }

  async prepare(
    ctx: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrPrepareDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      dec = this.evaluate(ctx);
    if (!dec.shouldRevise) {
      const res = await this.settleNoRevise(ctx, dec);
      return ok(ErrorCode.Success, {
        outcome:
          res.success && res.data?.outcome === "escalated_wait"
            ? "escalated_wait"
            : "skipped",
        iteration: dec.iteration,
        maxIterations: dec.maxIterations,
        feedbackMarkdown: "",
        expectedRemote: null,
        contextJson: "{}",
      });
    }
    await this.prPresenter.clearAutoReleaseGateLabels(repo, prNum);
    if (linkedIssue)
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        status: KanbanStatus.InProgress,
      });
    try {
      this.shell.setupPackageManager(
        { packageManager: config.packageManager, commands: config.commands },
        { cwd: ctx.cwd },
      );
      this.git.checkoutBranch(
        pr.baseBranch.getValue(),
        pr.headBranch.getValue(),
        "work",
        { cwd: ctx.cwd },
      );
      const expectedRemote = this.git.headSha({ cwd: ctx.cwd });
      return ok(ErrorCode.Success, {
        outcome: "ready",
        iteration: dec.iteration,
        maxIterations: dec.maxIterations,
        feedbackMarkdown: dec.feedbackMarkdown,
        expectedRemote,
        contextJson: JSON.stringify({
          prNumber: prNum.getValue(),
          prState: ctx.prState,
          headRef: pr.headBranch.getValue(),
          baseRef: pr.baseBranch.getValue(),
          iteration: dec.iteration,
          maxIterations: dec.maxIterations,
          feedbackMarkdown: dec.feedbackMarkdown,
          headSha: expectedRemote.getValue(),
        }),
      });
    } catch (err) {
      return this.failWithWait(ctx, err);
    }
  }

  async think(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>> {
    try {
      if (!prepared.expectedRemote)
        throw new Error("prepare did not record the PR head SHA.");
      await this.runReviser(ctx, prepared);
      this.shell.runQualityGates(ctx.config.commands, {
        restoreFormatterChanges: true,
        cwd: ctx.cwd,
      });
      if (!this.git.hasUncommittedChanges({ cwd: ctx.cwd }))
        throw new Error(
          "No code changes were produced to address the review feedback.",
        );
      return ok(
        ErrorCode.Success,
        this.git.exportPatch(prepared.expectedRemote, { cwd: ctx.cwd }),
      );
    } catch (err) {
      return this.failWithWait(ctx, err);
    }
  }

  async apply(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
    patch: PatchArtifactDto,
  ): Promise<LogicResult<RevisePrApplyResultDto>> {
    const { pullRequest: pr, config } = ctx;
    try {
      if (!this.publisher) throw new Error("IGitPublisher is not available.");
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        patch.changedFiles.join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
        );
      this.git.checkoutBranch(
        pr.baseBranch.getValue(),
        pr.headBranch.getValue(),
        "work",
        { cwd: ctx.cwd },
      );
      const commitSha = this.publisher.applyVerified(patch, patch.baseSha, {
        cwd: ctx.cwd,
        author: ctx.commitAuthor ?? {
          name: "ai-loop-bot",
          email: "ai-loop-bot@users.noreply.github.com",
        },
        message: `fix: address review feedback on #${pr.pullRequestNumber.getValue()} (round ${prepared.iteration}/${prepared.maxIterations})`,
      });
      // expectedRemote（prepare 時の PR ヘッド）と不一致なら --force-with-lease により push は拒否される。
      this.publisher.push(pr.headBranch, prepared.expectedRemote, {
        cwd: ctx.cwd,
      });
      await this.publishAfterPush(
        ctx,
        prepared.iteration,
        prepared.maxIterations,
        prepared.feedbackMarkdown,
      );
      return ok(ErrorCode.Success, {
        outcome: "revised",
        iteration: prepared.iteration,
        commitSha,
      });
    } catch (err) {
      return this.failWithWait(ctx, err);
    }
  }

  private async publishAfterPush(
    ctx: RevisePrContextDto,
    iteration: number,
    maxIterations: number,
    feedbackMarkdown: string,
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale,
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      dec = { iteration, maxIterations, feedbackMarkdown };
    const targetRev =
      (ctx.targetReviewId
        ? ctx.reviews.find((r) => r.id === ctx.targetReviewId)
        : undefined) ??
      ctx.reviews
        .filter(
          (r) =>
            String(r.state ?? "").toUpperCase() === "CHANGES_REQUESTED" &&
            !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
        )
        .at(-1);
    const sha = this.git.headSha({ cwd: ctx.cwd }).getValue() || "HEAD",
      changedFiles = this.git.changedFilesInLastCommit({ cwd: ctx.cwd });
    const replyTargets = this.prMergeLogic.selectRevisionReplyTargetComments(
      ctx.inlineComments,
      targetRev?.id ?? ctx.targetReviewId,
    );
    const sumOut = await this.claudeRepo
      .runJson<SummaryJson>({
        promptFileName: "revision-summarizer.md",
        tools: CLAUDE_TOOLS_NONE,
        maxTurns: CLAUDE_MAX_TURNS_TOOLLESS,
        model:
          config.anthropic?.models?.revisionSummarizer ??
          CLAUDE_DEFAULT_MODELS.revisionSummarizer,
        effort: config.anthropic?.efforts?.revisionSummarizer,
        maxBudgetUsd: config.anthropic?.maxBudgetUsd?.revisionSummarizer,
        oidcConfig: config.anthropic.oidc,
        cwd: ctx.cwd,
        variables: {
          PR_NUMBER: prNum.getValue(),
          ITERATION: dec.iteration,
          MAX_ITERATIONS: dec.maxIterations,
          REVIEW_FEEDBACK_MARKDOWN: dec.feedbackMarkdown || m.noFeedbackBody,
          REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
            replyTargets.map((c) => ({
              id: c.id,
              path: c.path,
              line: c.line ?? c.original_line,
              body: c.body,
            })),
          ),
          REVISION_DIFF: this.git.diffLastCommit(35_000, {
            cwd: ctx.cwd,
          }),
          OUTPUT_LANGUAGE: config.language,
        },
      })
      .catch((): SummaryJson => ({}));
    await this.prPresenter
      .postComment(
        repo,
        prNum,
        this.prMergeLogic.buildRevisionSummaryComment({
          reviewerLogin: targetRev?.user?.login,
          reviewUrl: targetRev?.html_url,
          iteration: dec.iteration,
          maxIterations: dec.maxIterations,
          commitSha: sha,
          summary: typeof sumOut.summary === "string" ? sumOut.summary : "",
          changedFiles,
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
          prNum,
          replyTargets.find((c) => c.id === id)?.in_reply_to_id ?? id,
          reply,
        )
        .catch(() => {});
    const reviewers = [
      ...(targetRev?.user?.login ? [targetRev.user.login] : []),
      ...config.reviewers,
    ];
    if (reviewers.length > 0)
      await this.prPresenter.requestReviewers(repo, prNum, reviewers);
    if (linkedIssue) {
      await this.issuePresenter.postComment(
        repo,
        linkedIssue.issueNumber,
        m.revisePushedComment(
          prNum.getValue(),
          dec.iteration,
          dec.maxIterations,
        ),
      );
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        status: KanbanStatus.InReview,
      });
    }
  }

  private async failWithWait(
    ctx: RevisePrContextDto,
    err: unknown,
  ): Promise<LogicResult<never>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale,
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    await this.prPresenter
      .setAutoReleaseGateLabel(repo, prNum, false)
      .catch(() => {});
    if (linkedIssue) {
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          status: KanbanStatus.Wait,
        })
        .catch(() => {});
      await this.issuePresenter
        .postWaitComment(
          repo,
          linkedIssue.issueNumber,
          m.reviseErrorWaitReason(prNum.getValue(), m.runLogSuffix(ctx.runUrl)),
          locale,
        )
        .catch(() => {});
    }
    return fail(
      ErrorCode.ExternalServiceError,
      err instanceof Error ? err.message : String(err),
    );
  }
}
