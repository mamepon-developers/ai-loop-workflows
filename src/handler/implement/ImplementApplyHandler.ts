import { inject, injectable } from "inversify";
import { getMessages } from "../../../core/entities/constants/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IImplementApplyHandler,
  ImplementContextDto,
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementThinkOutputDto,
} from "../interfaces/IImplementHandler.ts";

@injectable()
export class ImplementApplyHandler implements IImplementApplyHandler {
  constructor(
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.PatchVerificationLogic)
    private readonly patchVerifier: IPatchVerificationLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.GitPublisher) private readonly publisher: IGitPublisher,
  ) {}

  async apply(
    ctx: ImplementContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    const { issue, config } = ctx,
      locale = config.locale,
      m = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber;
    const retreatWait = async (extra = "") => {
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
          `${m.implementErrorWaitReason(m.runLogSuffix(ctx.runUrl))}${extra}`,
          locale,
        )
        .catch(() => {});
    };
    try {
      if (!prepared.workingBranch || !prepared.baseBranch || !prepared.baseSha)
        throw new Error("prepare result is incomplete.");
      const verified = this.patchVerifier.verify({
        expectedBaseSha: prepared.baseSha,
        artifact: thought.artifact,
        thinkResult: thought.thinkResult,
        guardrails: config.guardrails,
      });
      if (!verified.success) {
        const reason = verified.message ?? "Patch verification failed.",
          prNum =
            prepared.pullRequestNumber ??
            prepared.resume?.pullRequestNumber ??
            null;
        if (prNum) {
          await this.prPresenter
            .setAutoReleaseGateLabel(repo, prNum, false)
            .catch(() => {});
          await this.prPresenter
            .postComment(repo, prNum, reason)
            .catch(() => {});
        }
        await retreatWait(`\n\n${reason}`);
        return fail(verified.code, reason);
      }
      const workingBody = this.issuePresenter.applyVerifiedChecklist(
          prepared.currentIssueBody,
          [...(thought.verifiedChecklistIndices ?? [])],
        ),
        unmet = thought.unmetRequiredIndices ?? [];
      if (unmet.length > 0 || verified.data?.thinkResult.status === "wait") {
        if (workingBody !== prepared.currentIssueBody)
          await this.issuePresenter.updateIssueBody(repo, num, workingBody);
        throw new Error(
          `Unmet required acceptance criteria indices: [${unmet.join(", ")}]`,
        );
      }
      const workingBranch = prepared.workingBranch,
        baseBranch = prepared.baseBranch,
        baseVal = baseBranch.getValue(),
        resume = prepared.resume;
      if (!resume && this.git.checkoutCommit) {
        this.git.fetchBase(baseVal, { cwd: ctx.cwd });
        this.git.checkoutCommit(prepared.baseSha, workingBranch.getValue(), {
          cwd: ctx.cwd,
        });
      } else {
        this.git.checkoutBranch(
          baseVal,
          workingBranch.getValue(),
          resume ? "work" : "base",
          { cwd: ctx.cwd },
        );
      }
      const commitSha = this.publisher.applyVerified(
        thought.artifact,
        thought.artifact.baseSha,
        {
          cwd: ctx.cwd,
          author: ctx.commitAuthor ?? {
            name: "ai-loop-bot",
            email: "ai-loop-bot@users.noreply.github.com",
          },
          message: resume
            ? `fix: address review feedback on #${resume.pullRequestNumber.getValue()} (resumed from Wait)`
            : `feat: implement #${num.getValue()} (${issue.title})`,
        },
      );
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        this.git.changedFiles(baseVal, { cwd: ctx.cwd }).join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
        );
      this.publisher.push(workingBranch, prepared.expectedRemote, {
        cwd: ctx.cwd,
      });
      if (resume && !thought.qualityGateErrorMessage) {
        const targets = this.prMergeLogic.selectRevisionReplyTargetComments(
          resume.inlineComments,
          resume.targetReview.id,
        );
        await this.prPresenter
          .postComment(
            repo,
            resume.pullRequestNumber,
            this.prMergeLogic.buildRevisionSummaryComment({
              reviewerLogin: resume.targetReview.user?.login,
              reviewUrl: resume.targetReview.html_url,
              iteration: resume.iteration,
              maxIterations: config.guardrails.maxReviewIterations,
              commitSha: commitSha.getValue() || "HEAD",
              summary: thought.revisionSummary?.summary ?? "",
              changedFiles: verified.data?.changedFiles ?? [],
              resumedFromWait: true,
              locale,
            }),
          )
          .catch(() => {});
        for (const { comment_id: id, reply } of thought.revisionSummary
          ?.replies ?? [])
          await this.prPresenter
            .replyToReviewComment(
              repo,
              resume.pullRequestNumber,
              targets.find((c) => c.id === id)?.in_reply_to_id ?? id,
              reply,
            )
            .catch(() => {});
      }
      const rendered = this.prPresenter.renderIssuePr({
        issueNumber: num,
        issueTitle: issue.title,
        headBranch: workingBranch,
        baseBranch,
        parentProjectIssueNumber: prepared.isProjectBranch
          ? ctx.parentIssueNumber
          : null,
        template: config.pullRequest.issue,
        repoRoot: ctx.repoRoot,
        locale,
        issueKeyPrefix: config.issueKeyPrefix,
      });
      const pr = await this.prPresenter.createOrUpdatePullRequest(repo, {
        headBranch: workingBranch,
        baseBranch,
        title: rendered.title,
        body: rendered.body,
      });
      await this.prPresenter.addLabels(repo, pr.pullRequestNumber, [
        config.aiLabel,
      ]);
      if (
        thought.qualityGateErrorMessage ||
        verified.data?.thinkResult.status === "failed"
      )
        throw new Error(
          thought.qualityGateErrorMessage ??
            "Quality gates failed in Think stage.",
        );
      const reviewers = [
        ...(resume?.targetReview.user?.login
          ? [resume.targetReview.user.login]
          : []),
        ...config.reviewers,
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
      if (nextBody !== prepared.currentIssueBody)
        await this.issuePresenter.updateIssueBody(repo, num, nextBody);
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
        commitSha,
      });
    } catch (err) {
      await retreatWait();
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async failThink(
    ctx: ImplementContextDto,
    prepared: ImplementPrepareDto,
    reason: string,
  ): Promise<LogicResult<ImplementResultDto>> {
    const { issue, config } = ctx,
      locale = config.locale,
      m = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber,
      prNum =
        prepared.pullRequestNumber ??
        prepared.resume?.pullRequestNumber ??
        null;
    if (prNum) {
      await this.prPresenter
        .setAutoReleaseGateLabel(repo, prNum, false)
        .catch(() => {});
    }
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
      )
      .catch(() => {});
    return fail(ErrorCode.ExternalServiceError, reason);
  }
}
