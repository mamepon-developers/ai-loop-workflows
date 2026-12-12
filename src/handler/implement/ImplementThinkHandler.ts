import { mkdirSync, writeFileSync } from "node:fs";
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
import {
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
  type IShellExecutor,
  resolveImplementArtifactPaths,
} from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  PositiveIntVo,
  TextVo,
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IImplementThinkHandler,
  ImplementContextDto,
  ImplementPrepareDto,
  ImplementRevisionSummaryDto,
  ImplementThinkOutputDto,
} from "../interfaces/IImplementHandler.ts";

type AcceptanceJson = {
  verified_indices?: number[];
  unmet_required_indices?: number[];
};
type SummaryJson = { summary?: string; replies?: unknown };

@injectable()
export class ImplementThinkHandler implements IImplementThinkHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
  ) {}

  async think(
    ctx: ImplementContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      num = issue.issueNumber,
      anth = config.anthropic;
    try {
      if (!prepared.baseSha) throw new Error("Missing baseSha from prepare.");
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd: ctx.cwd },
      );
      const humanComments = this.kanbanLogic.formatHumanIssueComments(
          ctx.issueComments ?? [],
          undefined,
          locale,
        ),
        resume = prepared.resume,
        reviewSection = resume
          ? m.implementResumeReviewSection(
              resume.pullRequestNumber.getValue(),
              resume.reviewFeedbackMarkdown || m.noFeedbackBody,
              prepared.resumeDiff || m.noDiff,
            )
          : "";
      let agentErr: unknown = null;
      try {
        await this.claudeRepo.runAgent({
          promptFileName: "implementer.md",
          allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
          maxTurns: CLAUDE_MAX_TURNS.IMPLEMENTER,
          model:
            anth?.models?.implementer?.getValue() ??
            CLAUDE_DEFAULT_MODELS.implementer,
          effort: anth?.efforts?.implementer?.getValue(),
          maxBudgetUsd: anth?.maxBudgetUsd
            ? (anth.maxBudgetUsd.implementer?.getValue() ?? null)
            : undefined,
          oidcConfig: anth?.oidc?.toPlain(),
          cwd: ctx.cwd,
          variables: {
            ISSUE_NUMBER: num.getValue(),
            ISSUE_TITLE: issue.title.getValue(),
            ISSUE_BODY: issue.body.getValue(),
            HUMAN_COMMENTS: humanComments,
            REVIEW_FEEDBACK_SECTION: reviewSection,
            REPO_CONFIG_JSON:
              this.configLogic.buildPromptRepoConfigJson(config),
            CMD_LINT: config.commands.lint.getValue(),
            CMD_TYPECHECK: config.commands.typecheck.getValue(),
            CMD_BUILD: config.commands.build.getValue(),
            CMD_TEST: config.commands.test.getValue(),
            OUTPUT_LANGUAGE: config.language.getValue(),
          },
        });
      } catch (e) {
        agentErr = e;
      }
      let gateErr: unknown = null;
      try {
        this.shell.runQualityGates(config.commands, {
          restoreFormatterChanges: true,
          cwd: ctx.cwd,
        });
      } catch (e) {
        gateErr = e;
      }
      if (!this.git.hasUncommittedChanges({ cwd: ctx.cwd })) {
        if (agentErr !== null) throw agentErr;
        throw new Error("No code changes were produced by Claude Code.");
      }
      const artifact = this.git.exportPatch(prepared.baseSha, { cwd: ctx.cwd }),
        patchSlice = artifact.patch.getValue().slice(0, 35_000),
        unchecked = this.issuePresenter.extractUncheckedChecklist(
          prepared.currentIssueBody,
        );
      let verifiedIndices: number[] = [],
        unmetIndices: number[] = [];
      if (unchecked.length > 0 && gateErr === null && agentErr === null) {
        const check = await this.claudeRepo.runJson<AcceptanceJson>({
          promptFileName: "acceptance-checker.md",
          allowedTools: CLAUDE_TOOLS_JUDGE,
          maxTurns: CLAUDE_MAX_TURNS.ACCEPTANCE_CHECKER,
          model:
            anth?.models?.acceptanceChecker?.getValue() ??
            CLAUDE_DEFAULT_MODELS.acceptanceChecker,
          effort: anth?.efforts?.acceptanceChecker?.getValue(),
          maxBudgetUsd: anth?.maxBudgetUsd
            ? (anth.maxBudgetUsd.acceptanceChecker?.getValue() ?? null)
            : undefined,
          oidcConfig: anth?.oidc?.toPlain(),
          cwd: ctx.cwd,
          variables: {
            ISSUE_NUMBER: num.getValue(),
            ISSUE_TITLE: issue.title.getValue(),
            ISSUE_BODY: prepared.currentIssueBody,
            HUMAN_COMMENTS: humanComments,
            CHECKLIST_ITEMS_JSON: JSON.stringify(unchecked),
            QUALITY_GATES_STATUS: m.allQualityGatesPassed,
            IMPLEMENTED_DIFF: patchSlice,
            OUTPUT_LANGUAGE: config.language.getValue(),
          },
        });
        verifiedIndices = (check.verified_indices ?? []).filter(
          Number.isInteger,
        );
        unmetIndices = (check.unmet_required_indices ?? []).filter(
          Number.isInteger,
        );
      }
      let revisionSummary: ImplementRevisionSummaryDto | null = null;
      if (
        resume &&
        unmetIndices.length === 0 &&
        gateErr === null &&
        agentErr === null
      ) {
        const targets = this.prMergeLogic.selectRevisionReplyTargetComments(
          resume.inlineComments,
          resume.targetReview.id,
        );
        const sumOut = await this.claudeRepo
          .runJson<SummaryJson>({
            promptFileName: "revision-summarizer.md",
            tools: CLAUDE_TOOLS_NONE,
            maxTurns: CLAUDE_MAX_TURNS_TOOLLESS,
            model:
              anth?.models?.revisionSummarizer?.getValue() ??
              CLAUDE_DEFAULT_MODELS.revisionSummarizer,
            effort: anth?.efforts?.revisionSummarizer?.getValue(),
            maxBudgetUsd: anth?.maxBudgetUsd
              ? (anth.maxBudgetUsd.revisionSummarizer?.getValue() ?? null)
              : undefined,
            oidcConfig: anth?.oidc?.toPlain(),
            cwd: ctx.cwd,
            variables: {
              PR_NUMBER: resume.pullRequestNumber.getValue(),
              ITERATION: resume.iteration,
              MAX_ITERATIONS: config.guardrails.maxReviewIterations.getValue(),
              REVIEW_FEEDBACK_MARKDOWN:
                resume.reviewFeedbackMarkdown || m.noFeedbackBody,
              REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
                targets.map((c) => ({
                  id: c.id,
                  path: c.path,
                  line: c.line ?? c.original_line,
                  body: c.body,
                })),
              ),
              REVISION_DIFF: patchSlice,
              OUTPUT_LANGUAGE: config.language.getValue(),
            },
          })
          .catch((): SummaryJson => ({}));
        revisionSummary = {
          summary: typeof sumOut.summary === "string" ? sumOut.summary : "",
          replies: this.prMergeLogic.sanitizeRevisionReplies(
            sumOut.replies,
            targets.map((c) => c.id),
          ),
        };
      }
      const vSet = new Set(verifiedIndices),
        uSet = new Set(unmetIndices),
        status =
          gateErr !== null || agentErr !== null
            ? ThinkResultStatusVo.Failed
            : unmetIndices.length > 0
              ? ThinkResultStatusVo.Wait
              : ThinkResultStatusVo.Success,
        thinkResult: ThinkResultDto = {
          schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
          status,
          qualityGates: [
            {
              name: new TextVo("quality-gates"),
              passed: new FlagVo(gateErr === null),
            },
          ],
          acceptanceCriteria: unchecked.map((i) => ({
            criterion: new TextVo(i.text),
            satisfied: new FlagVo(vSet.has(i.index) && !uSet.has(i.index)),
          })),
        },
        resultJson = serializeThinkResult(thinkResult),
        qualityGateErrorMessage =
          gateErr === null
            ? null
            : gateErr instanceof Error
              ? gateErr.message
              : String(gateErr),
        agentErrorMessage =
          agentErr === null
            ? null
            : agentErr instanceof Error
              ? agentErr.message
              : String(agentErr);
      if (ctx.artifactDir) {
        mkdirSync(ctx.artifactDir, { recursive: true });
        const paths = resolveImplementArtifactPaths(ctx.artifactDir);
        writeFileSync(
          paths.patchPath,
          serializePatchArtifact(artifact, {
            verifiedChecklistIndices: verifiedIndices,
            unmetRequiredIndices: unmetIndices,
            qualityGateErrorMessage,
            agentErrorMessage,
            revisionSummary,
          }),
          "utf8",
        );
        writeFileSync(paths.thinkResultPath, resultJson, "utf8");
      }
      return ok(ErrorCode.Success, {
        artifact,
        thinkResult,
        resultJson,
        verifiedChecklistIndices: verifiedIndices,
        unmetRequiredIndices: unmetIndices,
        qualityGateErrorMessage,
        agentErrorMessage,
        revisionSummary,
      });
    } catch (err) {
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
