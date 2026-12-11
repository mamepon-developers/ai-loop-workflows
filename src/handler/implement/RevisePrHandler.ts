import { inject, injectable } from "inversify";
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
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  IRevisePrHandler,
  RevisePrContextDto,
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
  ) {}
  async handle(
    ctx: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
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
    if (!dec.shouldRevise) {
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
      this.shell.run(
        `git fetch origin ${shellQuote(baseRef)} ${shellQuote(headRef)} && git checkout -B ${shellQuote(headRef)} ${shellQuote(`origin/${headRef}`)}`,
        { cwd: ctx.cwd },
      );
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
          CURRENT_PR_DIFF: this.shell
            .capture(`git diff ${shellQuote(`origin/${baseRef}...HEAD`)}`, {
              cwd: ctx.cwd,
            })
            .slice(0, 35_000),
          REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
          CMD_LINT: config.commands.lint.getValue(),
          CMD_TYPECHECK: config.commands.typecheck.getValue(),
          CMD_BUILD: config.commands.build.getValue(),
          CMD_TEST: config.commands.test.getValue(),
          OUTPUT_LANGUAGE: config.language.getValue(),
        },
      });
      this.shell.runQualityGates(config.commands, {
        restoreFormatterChanges: true,
        cwd: ctx.cwd,
      });
      if (
        !this.shell.capture("git status --porcelain", { cwd: ctx.cwd }).trim()
      )
        throw new Error(
          "No code changes were produced to address the review feedback.",
        );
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
        this.shell.capture(
          `git diff --name-only --no-renames ${shellQuote(`origin/${baseRef}...HEAD`)}`,
          { cwd: ctx.cwd },
        ),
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
      const sha =
          this.shell.capture("git rev-parse HEAD", { cwd: ctx.cwd }).trim() ||
          "HEAD",
        changedFiles = this.shell
          .capture("git diff --name-only HEAD~1 HEAD", { cwd: ctx.cwd })
          .split("\n")
          .map((f) => f.trim())
          .filter(Boolean);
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
            REVISION_DIFF: this.shell
              .capture("git diff HEAD~1 HEAD", { cwd: ctx.cwd })
              .slice(0, 35_000),
            OUTPUT_LANGUAGE: config.language.getValue(),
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
      return ok(ErrorCode.Success, {
        outcome: "revised",
        iteration: dec.iteration,
      });
    } catch (err) {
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
            m.reviseErrorWaitReason(
              prNum.getValue(),
              m.runLogSuffix(ctx.runUrl),
            ),
            locale,
            WaitReasonCategory.ExecutionError,
          )
          .catch(() => {});
      }
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
