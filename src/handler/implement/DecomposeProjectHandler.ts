import { inject, injectable } from "inversify";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  PROJECT_DECOMPOSED_MARKER,
} from "../../../core/entities/constants/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import type { IssueNumber } from "../../../core/entities/vo/index.ts";
import { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  IProjectLogic,
  RawChildTaskInputDto,
} from "../../logic/interfaces/IProjectLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type {
  CreatedIssueDto,
  IIssuePresenter,
} from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  DecomposeProjectContextDto,
  DecomposeProjectResultDto,
  IDecomposeProjectHandler,
} from "../interfaces/IDecomposeProjectHandler.ts";

type DecomposerJson = {
  needs_human_decision?: boolean;
  decision_reason?: string;
  decomposition_summary?: string;
  tasks?: Array<
    RawChildTaskInputDto & {
      overview?: string;
      investigation?: string;
      acceptance_criteria?: string;
      test_plan?: string;
      risk_rationale?: string;
    }
  >;
};
const stripHeading = (t?: string): string =>
  String(t ?? "")
    .trim()
    .replace(/^##\s*\d+\..*\r?\n+/, "")
    .trim();

@injectable()
export class DecomposeProjectHandler implements IDecomposeProjectHandler {
  constructor(
    @inject(DI_TYPES.ProjectLogic) private readonly projectLogic: IProjectLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
  ) {}

  async handle(
    ctx: DecomposeProjectContextDto,
  ): Promise<LogicResult<DecomposeProjectResultDto>> {
    const { issue, config } = ctx,
      repo = issue.repository,
      num = issue.issueNumber,
      aiLabel = config.aiLabel.getValue(),
      g = config.guardrails;
    if (
      !this.projectLogic.evaluateDecompositionEligibility({
        issueState: issue.state,
        issueBody: issue.body,
        currentLabels: issue.labels,
        issueEvents: ctx.issueEvents,
        aiLabel: config.aiLabel,
        hasParent: ctx.hasParent,
        existingSubIssueCount: ctx.existingSubIssueCount,
      }).eligible
    ) {
      return ok(ErrorCode.Success, {
        outcome: "skipped",
        createdChildNumbers: [],
        integrationBranch: null,
      });
    }
    await this.kanbanPresenter.syncIssueKanban({
      repository: repo,
      issueNumber: num,
      board: config.board,
      status: KanbanStatus.Project,
    });
    const createdChildNumbers: IssueNumber[] = [];
    try {
      const out = await this.claudeRepo.runJson<DecomposerJson>({
        promptFileName: "project-decomposer.md",
        allowedTools: CLAUDE_TOOLS_READONLY,
        maxTurns: CLAUDE_MAX_TURNS.PROJECT_DECOMPOSER,
        oidcConfig: config.anthropic.oidc,
        variables: {
          ISSUE_TITLE: issue.title,
          ISSUE_BODY: issue.body.trim() || "(本文なし)",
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
          PROTECTED_GLOBS:
            g.protectedGlobs.length > 0
              ? g.protectedGlobs.join(", ")
              : "(なし)",
        },
      });
      const rawTasks = Array.isArray(out.tasks)
        ? out.tasks.filter((t) => Boolean(String(t?.title ?? "").trim()))
        : [];
      if (out.needs_human_decision === true || rawTasks.length === 0) {
        await this.kanbanPresenter.syncIssueKanban({
          repository: repo,
          issueNumber: num,
          board: config.board,
          status: KanbanStatus.Wait,
        });
        await this.issuePresenter.postWaitComment(
          repo,
          num,
          `${out.decision_reason || "Project 要件に設計判断が必要な箇所があり、安全な子 Issue 分割を一意に確定できませんでした。"}\n\n補足コメントまたは本文を追記のうえ、再度 \`status:project\`（および \`${aiLabel}\`）ラベルを付与してください。`,
        );
        return ok(ErrorCode.Success, {
          outcome: "escalated_wait",
          createdChildNumbers: [],
          integrationBranch: null,
        });
      }
      const projectBranch = this.projectLogic.buildProjectBaseBranch(
        num,
        config.branches.projectBase,
      );
      await this.prPresenter.createRemoteBranchFromBase(
        repo,
        projectBranch,
        ctx.defaultBranch,
      );
      const branchNote = `統合ブランチ: \`${projectBranch.getValue()}\`（base: \`${ctx.defaultBranch.getValue()}\`）— 子 Issue の PR はこのブランチ向けに作成されます。`;

      const prepared = rawTasks.map((raw, idx) => {
        const norm = this.projectLogic.normalizeDecomposedChildTask(
          raw,
          g.riskMatrix,
        );
        const banner = !norm.aiEligible
          ? `> ⚠️ **人間対応タスク（Status: \`Backlog\`）**: 保護パス変更またはリスク基準超過を伴うため \`${aiLabel}\` ラベルは付与していません。\n\n`
          : "";
        const body = this.issuePresenter.renderSpecBody({
          AUTHOR_NOTES_BLOCK: `> **親 Project**: #${num.getValue()}（推奨着手順: Step ${idx + 1}/${rawTasks.length}）\n\n`,
          HUMAN_DECISION_BANNER: banner,
          AI_LABEL: aiLabel,
          IMPACT: norm.impact.getValue(),
          SEVERITY: norm.severity.getValue(),
          OVERVIEW_SECTION: stripHeading(raw.overview) || norm.title,
          INVESTIGATION_SECTION:
            stripHeading(raw.investigation) || "（調査結果なし）",
          ACCEPTANCE_CRITERIA_SECTION:
            stripHeading(raw.acceptance_criteria) ||
            `- [ ] \`${config.commands.typecheck}\` および \`${config.commands.test}\` がエラーなしで通る。`,
          TEST_PLAN_SECTION:
            stripHeading(raw.test_plan) ||
            `- \`${config.commands.test}\` を実行し全テストが pass することを確認します。`,
          RISK_RATIONALE_SECTION:
            stripHeading(raw.risk_rationale) ||
            `- Impact: ${norm.impact.getValue()} / Severity: ${norm.severity.getValue()}`,
        });
        return { idx, norm, body };
      });
      const created: Array<{
        child: CreatedIssueDto;
        item: (typeof prepared)[number];
      }> = [];
      for (const item of prepared) {
        const child = await this.issuePresenter.createIssue(repo, {
          title: item.norm.title,
          body: "",
        });
        createdChildNumbers.push(child.issueNumber);
        await this.issuePresenter.linkSubIssue(repo, {
          parentIssueNumber: num,
          parentNodeId: ctx.issueNodeId,
          childIssueNumber: child.issueNumber,
          childNodeId: child.nodeId,
          childDatabaseId: child.id,
        });
        created.push({ child, item });
      }
      const lines: string[] = [];
      for (const {
        child,
        item: { idx, norm, body },
      } of created) {
        await this.issuePresenter.updateIssueBody(
          repo,
          child.issueNumber,
          body,
        );
        if (norm.aiEligible)
          await this.issuePresenter.addLabels(repo, child.issueNumber, [
            config.aiLabel,
          ]);
        await this.kanbanPresenter.syncIssueKanban({
          repository: repo,
          issueNumber: child.issueNumber,
          board: config.board,
          status: norm.initialStatus,
          impact: norm.impact,
          severity: norm.severity,
        });
        lines.push(
          `${idx + 1}. #${child.issueNumber.getValue()} ${norm.title} — ${norm.aiEligible ? `🤖 \`${aiLabel}\`` : "👤 人間対応"} (\`${norm.impact.getValue()} × ${norm.severity.getValue()}\`, Status: \`Backlog\`)`,
        );
      }
      const baseBody = (
          ctx.reloadParentBody ? await ctx.reloadParentBody() : issue.body
        ).trim(),
        summary = out.decomposition_summary?.trim() ?? "";
      const section = [
        PROJECT_DECOMPOSED_MARKER,
        "## 分割された子 Issue（Sub-issues）",
        `${branchNote}\n`,
        `${this.issuePresenter.formatProjectIntegrationPrLine()}\n`,
        summary ? `${summary}\n` : "",
        ...lines,
      ]
        .filter(Boolean)
        .join("\n");
      await this.issuePresenter.updateIssueBody(
        repo,
        num,
        baseBody ? `${baseBody}\n\n---\n\n${section}\n` : `${section}\n`,
      );
      await this.issuePresenter.postComment(
        repo,
        num,
        `🗂️ **Project タスク分割完了（子 Issue ${lines.length} 件を作成）**:\n\n${branchNote}\n\n${summary ? `${summary}\n\n` : ""}${lines.join("\n")}`,
      );
      return ok(ErrorCode.Success, {
        outcome: "decomposed",
        createdChildNumbers,
        integrationBranch: projectBranch,
      });
    } catch (err) {
      const partial =
        createdChildNumbers.length > 0
          ? `\n\n> ℹ️ 作成済みの子 Issue: ${createdChildNumbers.map((n) => `#${n.getValue()}`).join(", ")}`
          : "";
      await this.kanbanPresenter
        .syncIssueKanban({
          repository: repo,
          issueNumber: num,
          board: config.board,
          status: KanbanStatus.Wait,
        })
        .catch(() => {});
      await this.issuePresenter
        .postWaitComment(
          repo,
          num,
          `Project タスク分割中にエラーが発生しました${ctx.runUrl ? `（実行ログ: ${ctx.runUrl}）` : ""}。${partial}`,
        )
        .catch(() => {});
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
