import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_NONE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type PatchArtifactDto,
  serializePatchArtifact,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  extractProtectedPathFailureReason,
  formatQualityGateFailure,
  type IShellExecutor,
  type QualityGateFailureDetail,
  resolveRevisePrArtifactPaths,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  KanbanStatus,
  PositiveIntVo,
  stringifyWithVo,
  TextVo,
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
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
  RevisePrRevisionSummaryDto,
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
    @inject(DI_TYPES.PatchVerificationLogic)
    @optional()
    private readonly patchVerifier?: IPatchVerificationLogic,
  ) {}

  async handle(
    ctx: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      dec = this.evaluate(ctx);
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
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd: ctx.cwd },
      );
      const baseRef = pr.baseBranch.getValue(),
        headRef = pr.headBranch.getValue();
      this.git.checkoutBranch(baseRef, headRef, "work", { cwd: ctx.cwd });
      await this.runReviser(ctx, dec);
      let qualityGateError: unknown = null;
      try {
        this.shell.runQualityGates(config.commands, {
          restoreFormatterChanges: true,
          cwd: ctx.cwd,
        });
      } catch (gateErr) {
        qualityGateError = gateErr;
      }
      if (!this.git.hasUncommittedChanges({ cwd: ctx.cwd })) {
        if (qualityGateError !== null) {
          return this.failWithWait(
            ctx,
            qualityGateError,
            formatQualityGateFailure(qualityGateError),
          );
        }
        throw new Error(
          "No code changes were produced to address the review feedback.",
        );
      }
      const author = ctx.commitAuthor ?? {
        name: "toheros-bot",
        email: "toheros-bot@users.noreply.github.com",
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
      if (qualityGateError !== null) {
        const detail = formatQualityGateFailure(qualityGateError),
          m = getMessages(config.locale.getValue());
        await this.prPresenter
          .postComment(
            repo,
            prNum,
            m.qualityGateFailureDetail(detail.block, detail.truncated),
          )
          .catch(() => {});
        return this.failWithWait(ctx, qualityGateError, detail);
      }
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
      locale: config.locale.getValue(),
    });
  }

  private async settleNoRevise(
    ctx: RevisePrContextDto,
    dec: ReturnType<RevisePrHandler["evaluate"]>,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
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
          WaitReasonCategory.ReviewLimitExceeded,
          config.aiLabel,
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
      locale = config.locale.getValue(),
      m = getMessages(locale),
      prNum = pr.pullRequestNumber,
      baseRef = pr.baseBranch.getValue();
    await this.claudeRepo.runAgent({
      promptFileName: "pr-reviser.md",
      allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
      maxTurns: CLAUDE_MAX_TURNS.PR_REVISER,
      model:
        config.anthropic?.models?.prReviser?.getValue() ??
        CLAUDE_DEFAULT_MODELS.prReviser,
      effort: config.anthropic?.efforts?.prReviser?.getValue(),
      maxBudgetUsd: config.anthropic?.maxBudgetUsd
        ? (config.anthropic.maxBudgetUsd.prReviser?.getValue() ?? null)
        : undefined,
      oidcConfig: config.anthropic?.oidc?.toPlain(),
      cwd: ctx.cwd,
      variables: {
        PR_NUMBER: prNum.getValue(),
        ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
        ISSUE_TITLE: linkedIssue?.title.getValue() || pr.title.getValue(),
        ISSUE_BODY: linkedIssue?.body.getValue() || m.noLinkedIssueBody,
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
        CMD_LINT: config.commands.lint.getValue(),
        CMD_TYPECHECK: config.commands.typecheck.getValue(),
        CMD_BUILD: config.commands.build.getValue(),
        CMD_TEST: config.commands.test.getValue(),
        OUTPUT_LANGUAGE: config.language.getValue(),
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
      if (!ctx.artifactDir) {
        this.shell.setupPackageManager(
          {
            packageManager: config.packageManager.getValue(),
            commands: config.commands,
          },
          { cwd: ctx.cwd },
        );
      }
      this.git.checkoutBranch(
        pr.baseBranch.getValue(),
        pr.headBranch.getValue(),
        "work",
        { cwd: ctx.cwd },
      );
      const expectedRemote = this.git.headSha({ cwd: ctx.cwd }),
        contextJson = stringifyWithVo({
          repository: repo.getValue(),
          prNumber: prNum.getValue(),
          prState: ctx.prState.getValue(),
          headRef: pr.headBranch.getValue(),
          baseRef: pr.baseBranch.getValue(),
          prTitle: pr.title.getValue(),
          prBody: pr.body.getValue(),
          prLabels: pr.labels.map((l) => l.getValue()),
          linkedIssue: linkedIssue
            ? {
                issueNumber: linkedIssue.issueNumber.getValue(),
                state: linkedIssue.state.getValue(),
                title: linkedIssue.title.getValue(),
                body: linkedIssue.body.getValue(),
                labels: linkedIssue.labels.map((l) => l.getValue()),
              }
            : null,
          linkedIssueComments: ctx.linkedIssueComments ?? [],
          config,
          reviews: ctx.reviews,
          inlineComments: ctx.inlineComments,
          targetReviewId: ctx.targetReviewId ?? null,
          commitAuthor: ctx.commitAuthor ?? null,
          runUrl: ctx.runUrl ?? null,
          iteration: dec.iteration,
          maxIterations: dec.maxIterations,
          feedbackMarkdown: dec.feedbackMarkdown,
          headSha: expectedRemote.getValue(),
        });
      if (ctx.artifactDir) {
        mkdirSync(ctx.artifactDir, { recursive: true });
        writeFileSync(
          resolveRevisePrArtifactPaths(ctx.artifactDir).contextPath,
          contextJson,
          "utf8",
        );
      }
      return ok(ErrorCode.Success, {
        outcome: "ready",
        iteration: dec.iteration,
        maxIterations: dec.maxIterations,
        feedbackMarkdown: dec.feedbackMarkdown,
        expectedRemote,
        contextJson,
      });
    } catch (err) {
      return this.failWithWait(ctx, err);
    }
  }

  private async summarizeRevision(
    ctx: RevisePrContextDto,
    dec: { iteration: number; maxIterations: number; feedbackMarkdown: string },
    revisionDiff: string,
  ): Promise<RevisePrRevisionSummaryDto> {
    const { pullRequest: pr, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      targetRev = this.resolveTargetReview(ctx),
      replyTargets = this.prMergeLogic.selectRevisionReplyTargetComments(
        ctx.inlineComments,
        targetRev?.id ?? ctx.targetReviewId,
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
          PR_NUMBER: pr.pullRequestNumber.getValue(),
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
          REVISION_DIFF: revisionDiff,
          OUTPUT_LANGUAGE: config.language.getValue(),
        },
      })
      .catch((): SummaryJson => ({}));
    return {
      summary: typeof sumOut.summary === "string" ? sumOut.summary : "",
      replies: this.prMergeLogic.sanitizeRevisionReplies(
        sumOut.replies,
        replyTargets.map((c) => c.id),
      ),
    };
  }

  private resolveTargetReview(ctx: RevisePrContextDto) {
    return (
      (ctx.targetReviewId
        ? ctx.reviews.find((r) => r.id === ctx.targetReviewId)
        : undefined) ??
      ctx.reviews
        .filter(
          (r) =>
            String(r.state ?? "").toUpperCase() === "CHANGES_REQUESTED" &&
            !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
        )
        .at(-1)
    );
  }

  async think(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>> {
    let gateErr: unknown = null;
    try {
      if (!prepared.expectedRemote)
        throw new Error("prepare did not record the PR head SHA.");
      if (ctx.artifactDir) {
        this.shell.setupPackageManager(
          {
            packageManager: ctx.config.packageManager.getValue(),
            commands: ctx.config.commands,
          },
          { cwd: ctx.cwd },
        );
      }
      await this.runReviser(ctx, prepared);
      try {
        this.shell.runQualityGates(ctx.config.commands, {
          restoreFormatterChanges: true,
          cwd: ctx.cwd,
        });
      } catch (e) {
        gateErr = e;
      }
      if (!this.git.hasUncommittedChanges({ cwd: ctx.cwd })) {
        if (gateErr !== null) throw gateErr;
        throw new Error(
          "No code changes were produced to address the review feedback.",
        );
      }
      if (gateErr !== null && !ctx.artifactDir) {
        throw gateErr;
      }
      const artifact = this.git.exportPatch(prepared.expectedRemote, {
        cwd: ctx.cwd,
      });
      if (ctx.artifactDir) {
        const revisionSummary =
            gateErr === null
              ? await this.summarizeRevision(
                  ctx,
                  prepared,
                  artifact.patch.getValue().slice(0, 35_000),
                )
              : null,
          thinkResult: ThinkResultDto = {
            schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
            status:
              gateErr !== null
                ? ThinkResultStatusVo.Failed
                : ThinkResultStatusVo.Success,
            qualityGates: [
              {
                name: new TextVo("quality-gates"),
                passed: new FlagVo(gateErr === null),
              },
            ],
            acceptanceCriteria: [],
          },
          qualityGateErrorMessage =
            gateErr === null
              ? null
              : gateErr instanceof Error
                ? gateErr.message
                : String(gateErr),
          paths = resolveRevisePrArtifactPaths(ctx.artifactDir);
        mkdirSync(ctx.artifactDir, { recursive: true });
        writeFileSync(
          paths.patchPath,
          serializePatchArtifact(artifact, {
            revisionSummary,
            qualityGateErrorMessage,
          }),
          "utf8",
        );
        writeFileSync(
          paths.thinkResultPath,
          serializeThinkResult(thinkResult),
          "utf8",
        );
      }
      return ok(ErrorCode.Success, artifact);
    } catch (err) {
      if (ctx.artifactDir) {
        return fail(
          ErrorCode.ExternalServiceError,
          err instanceof Error ? err.message : String(err),
        );
      }
      return this.failWithWait(
        ctx,
        err,
        gateErr !== null ? formatQualityGateFailure(gateErr) : null,
      );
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
      if (this.patchVerifier && ctx.thinkResult && prepared.expectedRemote) {
        const verified = this.patchVerifier.verify({
          expectedBaseSha: prepared.expectedRemote,
          artifact: patch,
          thinkResult: ctx.thinkResult,
          guardrails: config.guardrails,
        });
        if (!verified.success) {
          throw new Error(verified.message ?? "Patch verification failed.");
        }
      }
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        patch.changedFiles.map((f) => f.getValue()).join("\n"),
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
          name: "toheros-bot",
          email: "toheros-bot@users.noreply.github.com",
        },
        message: `fix: address review feedback on #${pr.pullRequestNumber.getValue()} (round ${prepared.iteration}/${prepared.maxIterations})`,
      });
      // expectedRemote（prepare 時の PR ヘッド）と不一致なら --force-with-lease により push は拒否される。
      this.publisher.push(pr.headBranch, prepared.expectedRemote, {
        cwd: ctx.cwd,
      });
      const gateFailed =
        Boolean(ctx.qualityGateErrorMessage) ||
        Boolean(ctx.thinkResult?.status.equals(ThinkResultStatusVo.Failed));
      if (gateFailed) {
        const errText =
            ctx.qualityGateErrorMessage ??
            "Quality gates failed in Think stage.",
          detail = formatQualityGateFailure(errText),
          m = getMessages(config.locale.getValue());
        await this.prPresenter
          .postComment(
            pr.repository,
            pr.pullRequestNumber,
            m.qualityGateFailureDetail(detail.block, detail.truncated),
          )
          .catch(() => {});
        return this.failWithWait(ctx, new Error(errText), detail);
      }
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

  async failThink(
    ctx: RevisePrContextDto,
    reason: string,
  ): Promise<LogicResult<RevisePrResultDto>> {
    return this.failWithWait(ctx, new Error(reason));
  }

  private async publishAfterPush(
    ctx: RevisePrContextDto,
    iteration: number,
    maxIterations: number,
    feedbackMarkdown: string,
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      dec = { iteration, maxIterations, feedbackMarkdown },
      targetRev = this.resolveTargetReview(ctx),
      sha = this.git.headSha({ cwd: ctx.cwd }).getValue() || "HEAD",
      changedFiles = this.git.changedFilesInLastCommit({ cwd: ctx.cwd }),
      replyTargets = this.prMergeLogic.selectRevisionReplyTargetComments(
        ctx.inlineComments,
        targetRev?.id ?? ctx.targetReviewId,
      );
    const resolvedSummary: RevisePrRevisionSummaryDto =
      ctx.revisionSummary ??
      (ctx.artifactDir
        ? { summary: "", replies: [] }
        : await this.summarizeRevision(
            ctx,
            dec,
            this.git.diffLastCommit(35_000, { cwd: ctx.cwd }),
          ));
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
          summary: resolvedSummary.summary,
          changedFiles,
          locale,
        }),
      )
      .catch(() => {});
    for (const { comment_id: id, reply } of resolvedSummary.replies)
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
      ...config.reviewers.map((r) => r.getValue()),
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
    qualityGateDetail: QualityGateFailureDetail | null = null,
  ): Promise<LogicResult<never>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      protectedReason = extractProtectedPathFailureReason(err);
    await this.prPresenter
      .setAutoReleaseGateLabel(repo, prNum, false)
      .catch(() => {});
    if (protectedReason !== null) {
      await this.prPresenter
        .postComment(repo, prNum, protectedReason)
        .catch(() => {});
    }
    if (linkedIssue) {
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          status: KanbanStatus.Wait,
        })
        .catch(() => {});
      const detailSuffix =
        qualityGateDetail !== null
          ? `\n\n${m.qualityGateFailureDetail(
              qualityGateDetail.block,
              qualityGateDetail.truncated,
            )}`
          : protectedReason !== null
            ? `\n\n${protectedReason}`
            : "";
      await this.issuePresenter
        .postWaitComment(
          repo,
          linkedIssue.issueNumber,
          m.reviseErrorWaitReason(
            prNum.getValue(),
            m.runLogSuffix(ctx.runUrl),
          ) + detailSuffix,
          locale,
          WaitReasonCategory.ExecutionError,
          config.aiLabel,
        )
        .catch(() => {});
    }
    return fail(
      ErrorCode.ExternalServiceError,
      err instanceof Error ? err.message : String(err),
    );
  }
}
