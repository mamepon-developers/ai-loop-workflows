import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_JUDGE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import type { IShellExecutor } from "../../../core/entities/utility/index.ts";
import {
  KanbanStatus,
  type LabelName,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  AiJudgeResultInputDto,
  IRiskLogic,
} from "../../logic/interfaces/IRiskLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  EvaluateGateContextDto,
  EvaluateGateResultDto,
  IEvaluateGateHandler,
} from "../interfaces/IEvaluateGateHandler.ts";
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

@injectable()
export class EvaluateGateHandler implements IEvaluateGateHandler {
  constructor(
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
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
    @inject(DI_TYPES.VersionLogic)
    @optional()
    private readonly versionLogic?: IVersionLogic,
  ) {}

  /**
   * 実差分に基づく version_bump が現在の version:* より上位の場合のみ、Issue / PR のラベル更新と
   * PR base の feature/tag-<x.y.z> への切替を行う（降格はしない）。競合・失敗時は失敗理由を返す。
   */
  private async promoteVersion(
    ctx: EvaluateGateContextDto,
    rawBump: unknown,
  ): Promise<{
    readonly promoted?: VersionBumpVo;
    readonly failure?: string;
  }> {
    const v = this.versionLogic;
    if (!v || typeof rawBump !== "string") return {};
    const normalized = rawBump.trim().toLowerCase();
    if (!["patch", "minor", "major"].includes(normalized)) return {};
    const { pullRequest: pr, linkedIssue, config } = ctx,
      required = VersionBumpVo.fromValue(normalized),
      labels: LabelName[] = [...pr.labels, ...(linkedIssue?.labels ?? [])],
      current = v.resolveVersionBumpFromLabels(labels);
    if (required.compareTo(current) <= 0) return {};
    try {
      await this.prPresenter.syncVersionLabel(
        pr.repository,
        pr.pullRequestNumber,
        required,
      );
      if (linkedIssue)
        await this.kanbanPresenter.syncVersionLabel(
          pr.repository,
          linkedIssue.issueNumber,
          required,
          { target: "issue" },
        );
      const base = pr.baseBranch.getValue(),
        tagPattern = config.branches.tag,
        baseIsSwitchable =
          tagPattern.extractVersion(base) !== null ||
          (ctx.defaultBranch !== undefined &&
            base === ctx.defaultBranch.getValue());
      if (baseIsSwitchable && ctx.defaultBranch) {
        const tag = await resolveTagBaseBranch({
          versionLogic: v,
          prPresenter: this.prPresenter,
          repository: pr.repository,
          labels: [required.toLabel()],
          defaultBranch: ctx.defaultBranch,
          tagPattern,
        });
        if (tag && tag.baseBranch.getValue() !== base)
          await this.prPresenter.updatePullRequestBase(
            pr.repository,
            pr.pullRequestNumber,
            tag.baseBranch,
          );
      }
      return { promoted: required };
    } catch (err) {
      return { failure: err instanceof Error ? err.message : String(err) };
    }
  }

  async handle(
    ctx: EvaluateGateContextDto,
  ): Promise<LogicResult<EvaluateGateResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    if (
      !this.riskLogic.hasLabel(pr.labels, config.aiLabel) &&
      !(
        linkedIssue &&
        this.riskLogic.hasLabel(linkedIssue.labels, config.aiLabel)
      )
    ) {
      return ok(ErrorCode.Success, { outcome: "skipped", verdict: null });
    }
    try {
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd: ctx.cwd },
      );
      this.shell.runQualityGates(config.commands, { cwd: ctx.cwd });
    } catch (ciErr) {
      await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
      if (linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          status: KanbanStatus.Wait,
        });
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          m.gate2CiFailedWaitComment(
            prNum.getValue(),
            ciErr instanceof Error ? ciErr.message : String(ciErr),
          ),
        );
      }
      return fail(
        ErrorCode.ExternalServiceError,
        ciErr instanceof Error ? ciErr.message : String(ciErr),
      );
    }

    const baseRef = pr.baseBranch.getValue();
    let numstat = ctx.numstatOutput,
      rawDiff = ctx.rawDiffOutput;
    if (numstat === undefined || rawDiff === undefined) {
      this.git.fetchBase(baseRef, { cwd: ctx.cwd });
      numstat = numstat ?? this.git.numstatAgainst(baseRef, { cwd: ctx.cwd });
      rawDiff =
        rawDiff ??
        this.git.diffAgainst(baseRef, Number.POSITIVE_INFINITY, {
          cwd: ctx.cwd,
        });
    }
    if (config.guardrails.gate2.enabled.getValue() === false) {
      await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, true);
      if (linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          status: KanbanStatus.InReview,
        });
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          m.gate2DisabledEligibleComment(prNum.getValue()),
        );
      }
      return ok(ErrorCode.Success, {
        outcome: "gate2_disabled_eligible",
        verdict: null,
      });
    }

    const guardrailResult = this.diffGuardrailLogic.evaluate({
      numstatOutput: numstat,
      rawDiffOutput: rawDiff,
      guardrails: config.guardrails,
    });
    // 決定論的に判定が確定する場合（ハード違反で Wait 確定 / AI 判定項目がすべて無効）は Claude 呼び出しを省略する
    const hardViolation = guardrailResult.passed.getValue() === false,
      aiChecksDisabled =
        config.guardrails.gate2.checkRiskMatrix.getValue() === false &&
        config.guardrails.gate2.checkSpecAlignment.getValue() === false,
      skipAiJudge = hardViolation || aiChecksDisabled;
    const aiJudge = skipAiJudge
      ? null
      : await this.claudeRepo.runJson<
          AiJudgeResultInputDto & { reason?: string; version_bump?: string }
        >({
          promptFileName: "review-judge.md",
          allowedTools: CLAUDE_TOOLS_JUDGE,
          maxTurns: CLAUDE_MAX_TURNS.REVIEW_JUDGE,
          model:
            config.anthropic?.models?.reviewJudge?.getValue() ??
            CLAUDE_DEFAULT_MODELS.reviewJudge,
          effort: config.anthropic?.efforts?.reviewJudge?.getValue(),
          maxBudgetUsd: config.anthropic?.maxBudgetUsd
            ? (config.anthropic.maxBudgetUsd.reviewJudge?.getValue() ?? null)
            : undefined,
          oidcConfig: config.anthropic?.oidc?.toPlain(),
          cwd: ctx.cwd,
          variables: {
            ISSUE_TITLE: linkedIssue?.title.getValue() || m.noLinkedIssue,
            ISSUE_BODY: linkedIssue?.body.getValue() || "",
            HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
              ctx.linkedIssueComments ?? [],
              undefined,
              locale,
            ),
            GUARDRAIL_REPORT_JSON: JSON.stringify(
              {
                passed: guardrailResult.passed.getValue(),
                changedFilesCount: guardrailResult.changedFilesCount.getValue(),
                totalLinesChanged: guardrailResult.totalLinesChanged.getValue(),
                changedFiles: guardrailResult.changedFiles.map((f) =>
                  f.getValue(),
                ),
                violations: guardrailResult.violations.map((v) => v.getValue()),
              },
              null,
              2,
            ),
            PR_DIFF: rawDiff.slice(0, 35_000),
            OUTPUT_LANGUAGE: config.language.getValue(),
            CURRENT_VERSION_LABEL: (
              this.versionLogic?.resolveVersionBumpFromLabels([
                ...pr.labels,
                ...(linkedIssue?.labels ?? []),
              ]) ?? VersionBumpVo.fromValue(undefined)
            ).toLabel(),
          },
        });
    const promotion = await this.promoteVersion(ctx, aiJudge?.version_bump);
    const verdict = this.riskLogic.evaluateGate2({
      guardrailResult,
      // 省略時は空の判定結果を渡し、Impact / Severity を Medium へフォールバックさせる
      aiJudgeResult: aiJudge ?? {},
      guardrails: config.guardrails,
      locale,
    });
    // AI 判定項目がすべて無効（かつハード違反なし）の場合は、フォールバック値で impact / severity ラベルを上書きしない
    const keepRiskLabels = aiChecksDisabled && !hardViolation;
    const aiReason = skipAiJudge
      ? hardViolation
        ? m.gate2SkipAiHardViolationReason
        : m.gate2SkipAiChecksDisabledReason
      : (aiJudge?.reason ?? "");
    const promoteFailed = promotion.failure !== undefined;
    await this.prPresenter.setAutoReleaseGateLabel(
      repo,
      prNum,
      verdict.eligible.getValue() && !promoteFailed,
    );
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        status: promoteFailed ? KanbanStatus.Wait : verdict.nextStatus,
        impact: keepRiskLabels ? null : verdict.impact,
        severity: keepRiskLabels ? null : verdict.severity,
      });
      await this.issuePresenter.postComment(
        repo,
        linkedIssue.issueNumber,
        this.issuePresenter.renderReviewGateComment({
          pullRequestNumber: prNum,
          guardrail: guardrailResult,
          verdict,
          aiReason,
          locale,
        }),
      );
    }
    if (promoteFailed && linkedIssue)
      await this.issuePresenter.postWaitComment(
        repo,
        linkedIssue.issueNumber,
        m.promoteHoldWaitReason(
          prNum.getValue(),
          promotion.failure ?? "",
          m.runLogSuffix(ctx.runUrl),
        ),
        locale,
        WaitReasonCategory.ReleaseHold,
      );
    return ok(ErrorCode.Success, {
      outcome: "evaluated",
      verdict,
      promotedVersionBump: promotion.promoted,
    });
  }
}
