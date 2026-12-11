import { inject, injectable } from "inversify";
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
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IProjectLogic } from "../../logic/interfaces/IProjectLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  IImplementHandler,
  ImplementContextDto,
  ImplementResultDto,
} from "../interfaces/IImplementHandler.ts";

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
  ) {}
  async handle(
    ctx: ImplementContextDto,
  ): Promise<LogicResult<ImplementResultDto>> {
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
    const baseBranch = baseDec.baseBranch,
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
    let createdPrNumber: number | null = null;
    let qualityGateDetail: { block: string; truncated: boolean } | null = null;
    try {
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
        this.shell.run(
          `git fetch origin ${shellQuote(baseVal)} ${shellQuote(workVal)} && git checkout -B ${shellQuote(workVal)} ${shellQuote(`origin/${workVal}`)}`,
          { cwd: ctx.cwd },
        );
        resumeDiff = this.shell
          .capture(`git diff ${shellQuote(`origin/${baseVal}...HEAD`)}`, {
            cwd: ctx.cwd,
          })
          .slice(0, 35_000);
      } else
        this.shell.run(
          `git fetch origin ${shellQuote(baseVal)} && git checkout -B ${shellQuote(workVal)} ${shellQuote(`origin/${baseVal}`)}`,
          { cwd: ctx.cwd },
        );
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
      if (
        !this.shell.capture("git status --porcelain", { cwd: ctx.cwd }).trim()
      )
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
            IMPLEMENTED_DIFF: this.shell
              .capture(`git diff ${shellQuote(`origin/${baseVal}...HEAD`)}`, {
                cwd: ctx.cwd,
              })
              .slice(0, 35_000),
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
        this.shell.capture(
          `git diff --name-only --no-renames ${shellQuote(`origin/${baseVal}...HEAD`)}`,
          { cwd: ctx.cwd },
        ),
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
          sha =
            this.shell.capture("git rev-parse HEAD", { cwd: ctx.cwd }).trim() ||
            "HEAD",
          changedFiles = this.shell
            .capture("git diff --name-only HEAD~1 HEAD", { cwd: ctx.cwd })
            .split("\n")
            .map((f) => f.trim())
            .filter(Boolean);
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
