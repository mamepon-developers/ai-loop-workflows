import { inject, injectable } from "inversify";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_JUDGE,
} from "../../../core/entities/constants/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import type { IShellExecutor } from "../../../core/entities/utility/index.ts";
import { shellQuote } from "../../../core/entities/utility/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  AiJudgeResultInputDto,
  IRiskLogic,
} from "../../logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  EvaluateGateContextDto,
  EvaluateGateResultDto,
  IEvaluateGateHandler,
} from "../interfaces/IEvaluateGateHandler.ts";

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
  ) {}

  async handle(
    ctx: EvaluateGateContextDto,
  ): Promise<LogicResult<EvaluateGateResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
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
        { packageManager: config.packageManager, commands: config.commands },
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
          `❌ **関門②（PR #${prNum.getValue()} CI 品質検証）に失敗したため \`Wait\` へ移動しました**: 人間の確認・判断をお願いします。`,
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
      this.shell.run(`git fetch origin ${shellQuote(baseRef)}`, {
        cwd: ctx.cwd,
      });
      numstat =
        numstat ??
        this.shell.capture(
          `git diff --numstat ${shellQuote(`origin/${baseRef}...HEAD`)}`,
          { cwd: ctx.cwd },
        );
      rawDiff =
        rawDiff ??
        this.shell.capture(
          `git diff ${shellQuote(`origin/${baseRef}...HEAD`)}`,
          { cwd: ctx.cwd },
        );
    }
    if (config.guardrails.gate2.enabled === false) {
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
          `✅ **AI Review Gate: Auto-Release Eligible（関門② 差分・リスク監査スキップ設定）**\n\nCI 品質検証を通過し PR #${prNum.getValue()} に \`auto-release:eligible\` を付与しました。`,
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
    const hardViolation = guardrailResult.passed === false,
      aiChecksDisabled =
        config.guardrails.gate2.checkRiskMatrix === false &&
        config.guardrails.gate2.checkSpecAlignment === false,
      skipAiJudge = hardViolation || aiChecksDisabled;
    const aiJudge = skipAiJudge
      ? null
      : await this.claudeRepo.runJson<
          AiJudgeResultInputDto & { reason?: string }
        >({
          promptFileName: "review-judge.md",
          allowedTools: CLAUDE_TOOLS_JUDGE,
          maxTurns: CLAUDE_MAX_TURNS.REVIEW_JUDGE,
          oidcConfig: config.anthropic.oidc,
          cwd: ctx.cwd,
          variables: {
            ISSUE_TITLE: linkedIssue?.title || "(関連Issueなし)",
            ISSUE_BODY: linkedIssue?.body || "",
            HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
              ctx.linkedIssueComments ?? [],
            ),
            GUARDRAIL_REPORT_JSON: JSON.stringify(guardrailResult, null, 2),
            PR_DIFF: rawDiff.slice(0, 35_000),
            OUTPUT_LANGUAGE: config.language,
          },
        });
    const verdict = this.riskLogic.evaluateGate2({
      guardrailResult,
      // 省略時は空の判定結果を渡し、Impact / Severity を Medium へフォールバックさせる
      aiJudgeResult: aiJudge ?? {},
      guardrails: config.guardrails,
    });
    // AI 判定項目がすべて無効（かつハード違反なし）の場合は、フォールバック値で impact / severity ラベルを上書きしない
    const keepRiskLabels = aiChecksDisabled && !hardViolation;
    const aiReason = skipAiJudge
      ? hardViolation
        ? "決定論的判定のため AI 判定を省略しました（ハード制約違反により `Wait` が確定）。"
        : "決定論的判定のため AI 判定を省略しました（`gate2.checkRiskMatrix` / `gate2.checkSpecAlignment` がいずれも無効）。"
      : (aiJudge?.reason ?? "");
    await this.prPresenter.setAutoReleaseGateLabel(
      repo,
      prNum,
      verdict.eligible,
    );
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        status: verdict.nextStatus,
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
        }),
      );
    }
    return ok(ErrorCode.Success, { outcome: "evaluated", verdict });
  }
}
