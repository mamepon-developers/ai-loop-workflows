import { inject, injectable } from "inversify";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  LABEL_HUMAN_DECISION_REQUIRED,
  LABEL_PREFIX_STATUS,
} from "../../../core/entities/constants/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  IWriteSpecHandler,
  WriteSpecContextDto,
  WriteSpecResultDto,
} from "../interfaces/IWriteSpecHandler.ts";

type SpecWriterJson = {
  impact?: string;
  severity?: string;
  needs_human_decision?: boolean;
  decision_reason?: string;
  spec_markdown?: string;
  overview?: string;
  investigation?: string;
  acceptance_criteria?: string;
  test_plan?: string;
  risk_rationale?: string;
};
const stripHeading = (t?: string): string =>
  String(t ?? "")
    .trim()
    .replace(/^##\s*\d+\..*\r?\n+/, "")
    .trim();
const stripHtmlComments = (t?: string | null): string =>
  String(t ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!--[\s\S]*$/, "");

@injectable()
export class WriteSpecHandler implements IWriteSpecHandler {
  constructor(
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
  ) {}

  async handle(
    ctx: WriteSpecContextDto,
  ): Promise<LogicResult<WriteSpecResultDto>> {
    const { issue, config } = ctx,
      repo = issue.repository,
      num = issue.issueNumber,
      aiLabel = config.aiLabel.getValue(),
      isLabeled = ctx.eventAction.trim().toLowerCase() === "labeled";
    const elig = this.riskLogic.evaluateSpecWriteEligibility({
      eventAction: ctx.eventAction,
      issueState: issue.state,
      issueBody: issue.body,
      currentLabels: issue.labels,
      issueEvents: ctx.issueEvents,
      aiLabel: config.aiLabel,
      hasParent: ctx.hasParent,
      subIssueCount: ctx.subIssueCount,
      boardStatusOptionName: ctx.boardStatusOptionName,
      boardStatuses: config.board.statuses,
    });
    if (!elig.eligible) {
      if (!isLabeled && elig.syncProjectBoard) {
        await this.kanbanPresenter.syncIssueKanban({
          repository: repo,
          issueNumber: num,
          board: config.board,
          status: KanbanStatus.Project,
        });
        return ok(ErrorCode.Success, {
          outcome: "skipped",
          status: KanbanStatus.Project,
        });
      }
      if (
        !isLabeled &&
        !ctx.hasParent &&
        !issue.labels.some((l) =>
          l.getValue().toLowerCase().startsWith(LABEL_PREFIX_STATUS),
        )
      )
        await this.kanbanPresenter.syncIssueKanban({
          repository: repo,
          issueNumber: num,
          board: config.board,
          status: KanbanStatus.Backlog,
        });
      return ok(ErrorCode.Success, {
        outcome: "skipped",
        status: elig.effectiveStatus,
      });
    }
    await this.kanbanPresenter.syncIssueKanban({
      repository: repo,
      issueNumber: num,
      board: config.board,
      status: KanbanStatus.Backlog,
    });
    try {
      const authorNotes = stripHtmlComments(issue.body).trim(),
        g = config.guardrails;
      const spec = await this.claudeRepo.runJson<SpecWriterJson>({
        promptFileName: "spec-writer.md",
        allowedTools: CLAUDE_TOOLS_READONLY,
        maxTurns: CLAUDE_MAX_TURNS.SPEC_WRITER,
        oidcConfig: config.anthropic.oidc,
        variables: {
          ISSUE_TITLE: issue.title,
          ISSUE_NOTES: authorNotes || "(なし)",
          HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
            ctx.issueComments ?? [],
          ),
          REPO_CONFIG_JSON: JSON.stringify({ ...config, aiLabel }),
          OUTPUT_LANGUAGE: config.language,
          ALLOWED_RISK_CELLS: this.riskLogic.formatAllowedRiskCells(
            g.riskMatrix,
          ),
          MAX_CHANGED_FILES:
            g.maxChangedFiles && g.maxChangedFiles > 0
              ? String(g.maxChangedFiles)
              : "上限なし",
          MAX_CHANGED_LINES:
            g.gate1.maxChangedLines && g.gate1.maxChangedLines > 0
              ? String(g.gate1.maxChangedLines)
              : "上限なし",
        },
      });
      const impact = this.riskLogic.normalizeImpact(spec.impact, "Medium"),
        severity = this.riskLogic.normalizeSeverity(spec.severity, "Medium"),
        targetStatus = this.riskLogic.evaluateSpecInitialStatus(),
        needsDecision = spec.needs_human_decision === true;
      let latestBody = issue.body;
      if (ctx.reloadLatestState) {
        const l = await ctx.reloadLatestState(),
          recheck = this.riskLogic.evaluateSpecWriteEligibility({
            eventAction: ctx.eventAction,
            issueState: l.issue.state,
            issueBody: l.issue.body,
            currentLabels: l.issue.labels,
            issueEvents: l.issueEvents ?? ctx.issueEvents,
            aiLabel: config.aiLabel,
            hasParent: l.hasParent,
            subIssueCount: l.subIssueCount,
            boardStatusOptionName:
              l.boardStatusOptionName ?? ctx.boardStatusOptionName,
            boardStatuses: config.board.statuses,
          });
        if (!recheck.eligible)
          return ok(ErrorCode.Success, {
            outcome: "skipped",
            status: recheck.effectiveStatus,
          });
        latestBody = l.issue.body;
      }
      if (needsDecision)
        await this.issuePresenter.addLabels(repo, num, [
          LABEL_HUMAN_DECISION_REQUIRED,
        ]);
      if (
        this.riskLogic.shouldDeferBlankIssueSpec({
          needsHumanDecision: needsDecision,
          issueBody: latestBody,
        })
      ) {
        await this.issuePresenter.postComment(
          repo,
          num,
          `⚠️ **人間の判断が必要です（Status: \`Backlog\`）**: タイトルのみの Issue のため本文は変更せず、Status は **\`Backlog\`** のまま \`${LABEL_HUMAN_DECISION_REQUIRED}\` ラベルを付与しました。\n\n**確認事項**: ${String(spec.decision_reason ?? "").trim() || "仕様確定にあたり設計判断・要件の確認が必要です。"}\n\n- 初期 Impact: **${impact.getValue()}** / 初期 Severity: **${severity.getValue()}**`,
        );
        await this.kanbanPresenter.syncIssueKanban({
          repository: repo,
          issueNumber: num,
          board: config.board,
          status: targetStatus,
          impact,
          severity,
        });
        return ok(ErrorCode.Success, {
          outcome: "deferred_blank_human_decision",
          status: targetStatus,
        });
      }
      const banner = needsDecision
        ? `> ⚠️ **人間の判断が必要です（Status: \`Backlog\` / \`${LABEL_HUMAN_DECISION_REQUIRED}\`）**: ${spec.decision_reason || "仕様確定にあたり設計判断が必要です。"}\n\n`
        : "";
      const updatedBody = this.issuePresenter.renderSpecBody({
        AUTHOR_NOTES_BLOCK: authorNotes
          ? `> **作成者初期メモ**: ${authorNotes}\n\n`
          : "",
        HUMAN_DECISION_BANNER: banner,
        AI_LABEL: aiLabel,
        IMPACT: impact.getValue(),
        SEVERITY: severity.getValue(),
        OVERVIEW_SECTION:
          stripHeading(spec.overview) || stripHeading(spec.spec_markdown),
        INVESTIGATION_SECTION:
          stripHeading(spec.investigation) || "（調査結果なし）",
        ACCEPTANCE_CRITERIA_SECTION:
          stripHeading(spec.acceptance_criteria) ||
          `- [ ] \`${config.commands.typecheck}\` および \`${config.commands.test}\` がエラーなしで通る。`,
        TEST_PLAN_SECTION:
          stripHeading(spec.test_plan) ||
          `- \`${config.commands.test}\` を実行し全テストが pass することを確認します。`,
        RISK_RATIONALE_SECTION:
          stripHeading(spec.risk_rationale) ||
          `- Impact: ${impact.getValue()} / Severity: ${severity.getValue()}`,
      });
      await this.issuePresenter.updateIssueBody(repo, num, updatedBody);
      await this.kanbanPresenter.syncIssueKanban({
        repository: repo,
        issueNumber: num,
        board: config.board,
        status: targetStatus,
        impact,
        severity,
      });
      return ok(ErrorCode.Success, {
        outcome: "written",
        status: targetStatus,
      });
    } catch (err) {
      await this.issuePresenter
        .postComment(
          repo,
          num,
          `⚠️ **事前調査中にエラーが発生しました**: Status は **\`Backlog\`** のまま \`${LABEL_HUMAN_DECISION_REQUIRED}\` ラベルを付与しました。`,
        )
        .catch(() => {});
      await this.issuePresenter
        .addLabels(repo, num, [LABEL_HUMAN_DECISION_REQUIRED])
        .catch(() => {});
      await this.kanbanPresenter
        .syncIssueKanban({
          repository: repo,
          issueNumber: num,
          board: config.board,
          status: KanbanStatus.Backlog,
        })
        .catch(() => {});
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
