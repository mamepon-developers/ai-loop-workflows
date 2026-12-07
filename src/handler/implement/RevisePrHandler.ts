import { inject, injectable } from "inversify";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_JUDGE,
} from "../../../core/entities/constants/index.ts";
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
import { IssueNumber, KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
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
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      aiLabel = config.aiLabel.getValue();
    const dec = this.prMergeLogic.evaluateReviewRevision({
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      reviews: ctx.reviews,
      inlineComments: ctx.inlineComments,
      targetReviewId: ctx.targetReviewId,
      maxReviewIterations: config.guardrails.maxReviewIterations,
      aiLabel: config.aiLabel,
    });
    if (!dec.shouldRevise) {
      if (dec.escalateToWait) {
        await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
        if (linkedIssue) {
          await this.kanbanPresenter.syncIssueKanban({
            repository: repo,
            issueNumber: linkedIssue.issueNumber,
            board: config.board,
            status: KanbanStatus.Wait,
          });
          await this.issuePresenter.postWaitComment(
            repo,
            linkedIssue.issueNumber,
            `PR #${prNum.getValue()} の自動手直しを保留しました: ${dec.reason}`,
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
      await this.kanbanPresenter.syncIssueKanban({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        board: config.board,
        status: KanbanStatus.InProgress,
      });
    try {
      this.shell.setupPackageManager(
        { packageManager: config.packageManager, commands: config.commands },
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
        oidcConfig: config.anthropic.oidc,
        cwd: ctx.cwd,
        variables: {
          PR_NUMBER: prNum.getValue(),
          ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
          ISSUE_TITLE: linkedIssue?.title || pr.title,
          ISSUE_BODY: linkedIssue?.body || "(関連Issue本文なし)",
          HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
            ctx.linkedIssueComments ?? [],
          ),
          ITERATION: dec.iteration,
          MAX_ITERATIONS: dec.maxIterations,
          REVIEW_FEEDBACK_MARKDOWN: dec.feedbackMarkdown,
          CURRENT_PR_DIFF: this.shell
            .capture(`git diff ${shellQuote(`origin/${baseRef}...HEAD`)}`, {
              cwd: ctx.cwd,
            })
            .slice(0, 35_000),
          REPO_CONFIG_JSON: JSON.stringify({ ...config, aiLabel }),
          CMD_LINT: config.commands.lint,
          CMD_TYPECHECK: config.commands.typecheck,
          CMD_BUILD: config.commands.build,
          CMD_TEST: config.commands.test,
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
        name: "ai-loop-bot",
        email: "ai-loop-bot@users.noreply.github.com",
      };
      this.shell.run(
        `git config user.name ${shellQuote(author.name)} && git config user.email ${shellQuote(author.email)} && git add -A && git commit -m ${shellQuote(`fix: address review feedback on #${prNum.getValue()} (round ${dec.iteration}/${dec.maxIterations})`)}`,
        { cwd: ctx.cwd },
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
          allowedTools: CLAUDE_TOOLS_JUDGE,
          maxTurns: CLAUDE_MAX_TURNS.REVISION_SUMMARIZER,
          oidcConfig: config.anthropic.oidc,
          cwd: ctx.cwd,
          variables: {
            PR_NUMBER: prNum.getValue(),
            ITERATION: dec.iteration,
            MAX_ITERATIONS: dec.maxIterations,
            REVIEW_FEEDBACK_MARKDOWN: dec.feedbackMarkdown || "(指摘本文なし)",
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
            OUTPUT_LANGUAGE: config.language,
          },
        })
        .catch((): SummaryJson => ({}));
      await this.issuePresenter
        .postComment(
          repo,
          new IssueNumber(prNum.getValue()),
          this.prMergeLogic.buildRevisionSummaryComment({
            reviewerLogin: targetRev?.user?.login,
            reviewUrl: targetRev?.html_url,
            iteration: dec.iteration,
            maxIterations: dec.maxIterations,
            commitSha: sha,
            summary: typeof sumOut.summary === "string" ? sumOut.summary : "",
            changedFiles,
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
          `🔄 **PR #${prNum.getValue()} のレビュー指摘（Round ${dec.iteration}/${dec.maxIterations}）を反映して Push しました**: ステータスを \`InReview\` へ戻し再監査を実行します。`,
        );
        await this.kanbanPresenter.syncIssueKanban({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          board: config.board,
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
          .syncIssueKanban({
            repository: repo,
            issueNumber: linkedIssue.issueNumber,
            board: config.board,
            status: KanbanStatus.Wait,
          })
          .catch(() => {});
        await this.issuePresenter
          .postWaitComment(
            repo,
            linkedIssue.issueNumber,
            `PR #${prNum.getValue()} のレビュー手直し中に問題が発生しました${ctx.runUrl ? `（実行ログ: ${ctx.runUrl}）` : ""}。`,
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
