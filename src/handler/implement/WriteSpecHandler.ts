import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  getMessages,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../../../core/entities/constants/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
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
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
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
      locale = config.locale.getValue(),
      msg = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber,
      aiLabel = config.aiLabel.getValue();
    const elig = this.riskLogic.evaluateSpecWriteEligibility({
      eventAction: ctx.eventAction,
      issueState: issue.state,
      issueBody: issue.body.getValue(),
      currentLabels: issue.labels,
      issueEvents: ctx.issueEvents,
      aiLabel: config.aiLabel,
      hasParent: ctx.hasParent,
      subIssueCount: ctx.subIssueCount,
      locale,
    });
    if (!elig.eligible) {
      return ok(ErrorCode.Success, {
        outcome: "skipped",
        status: elig.effectiveStatus,
      });
    }
    // status:* ラベルは Claude 完了後（または catch 内）の 1 回に集約し、
    // 本文未記載の段階で labeled イベント（spec-writer / kanban-sync）を誘発しない。
    try {
      const authorNotes = stripHtmlComments(issue.body.getValue()).trim(),
        g = config.guardrails;
      const spec = await this.claudeRepo.runJson<SpecWriterJson>({
        promptFileName: "spec-writer.md",
        allowedTools: CLAUDE_TOOLS_READONLY,
        maxTurns: CLAUDE_MAX_TURNS.SPEC_WRITER,
        model:
          config.anthropic?.models?.specWriter?.getValue() ??
          CLAUDE_DEFAULT_MODELS.specWriter,
        effort: config.anthropic?.efforts?.specWriter?.getValue(),
        maxBudgetUsd: config.anthropic?.maxBudgetUsd
          ? (config.anthropic.maxBudgetUsd.specWriter?.getValue() ?? null)
          : undefined,
        oidcConfig: config.anthropic?.oidc?.toPlain(),
        variables: {
          ISSUE_TITLE: issue.title.getValue(),
          ISSUE_NOTES: authorNotes || msg.none,
          HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
            ctx.issueComments ?? [],
            undefined,
            locale,
          ),
          REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
          OUTPUT_LANGUAGE: config.language.getValue(),
          ALLOWED_RISK_CELLS: this.riskLogic.formatAllowedRiskCells(
            g.gate1.riskMatrix,
            locale,
          ),
          MAX_CHANGED_FILES:
            g.gate1.maxChangedFiles && g.gate1.maxChangedFiles > 0
              ? String(g.gate1.maxChangedFiles)
              : msg.unlimited,
          MAX_CHANGED_LINES:
            g.gate1.maxChangedLines && g.gate1.maxChangedLines > 0
              ? String(g.gate1.maxChangedLines)
              : msg.unlimited,
        },
      });
      const impact = this.riskLogic.normalizeImpact(spec.impact, "Medium"),
        severity = this.riskLogic.normalizeSeverity(spec.severity, "Medium"),
        targetStatus = this.riskLogic.evaluateSpecInitialStatus(),
        needsDecision = spec.needs_human_decision === true;
      let latestBody = issue.body.getValue();
      if (ctx.reloadLatestState) {
        const l = await ctx.reloadLatestState(),
          recheck = this.riskLogic.evaluateSpecWriteEligibility({
            eventAction: ctx.eventAction,
            issueState: l.issue.state,
            issueBody: l.issue.body.getValue(),
            currentLabels: l.issue.labels,
            issueEvents: l.issueEvents ?? ctx.issueEvents,
            aiLabel: config.aiLabel,
            hasParent: l.hasParent,
            subIssueCount: l.subIssueCount,
            locale,
          });
        if (!recheck.eligible)
          return ok(ErrorCode.Success, {
            outcome: "skipped",
            status: recheck.effectiveStatus,
          });
        latestBody = l.issue.body.getValue();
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
          msg.specBlankIssueDecisionComment(
            LABEL_HUMAN_DECISION_REQUIRED,
            String(spec.decision_reason ?? "").trim() ||
              msg.specBlankDecisionDefaultReason,
            impact.getValue(),
            severity.getValue(),
          ),
        );
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: num,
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
        ? msg.specHumanDecisionBanner(
            LABEL_HUMAN_DECISION_REQUIRED,
            spec.decision_reason || msg.specBannerDefaultReason,
          )
        : "";
      const specVars = {
        AUTHOR_NOTES_BLOCK: authorNotes
          ? msg.specAuthorNotesBlock(authorNotes)
          : "",
        HUMAN_DECISION_BANNER: banner,
        AI_LABEL: aiLabel,
        IMPACT: impact.getValue(),
        SEVERITY: severity.getValue(),
        OVERVIEW_SECTION:
          stripHeading(spec.overview) || stripHeading(spec.spec_markdown),
        INVESTIGATION_SECTION:
          stripHeading(spec.investigation) || msg.noInvestigation,
        ACCEPTANCE_CRITERIA_SECTION:
          stripHeading(spec.acceptance_criteria) ||
          msg.defaultAcceptanceCriteriaLine(
            config.commands.typecheck.getValue(),
            config.commands.test.getValue(),
          ),
        TEST_PLAN_SECTION:
          stripHeading(spec.test_plan) ||
          msg.defaultTestPlanLine(config.commands.test.getValue()),
        RISK_RATIONALE_SECTION:
          stripHeading(spec.risk_rationale) ||
          `- Impact: ${impact.getValue()} / Severity: ${severity.getValue()}`,
      };
      const updatedBody = this.issuePresenter.renderSpecBody(specVars, locale);
      await this.issuePresenter.updateIssueBody(repo, num, updatedBody);
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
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
          msg.specInvestigationErrorComment(LABEL_HUMAN_DECISION_REQUIRED),
        )
        .catch(() => {});
      await this.issuePresenter
        .addLabels(repo, num, [LABEL_HUMAN_DECISION_REQUIRED])
        .catch(() => {});
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: num,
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
