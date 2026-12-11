import { readFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../../repository/interfaces/IOidcAuthProvider.ts";
import type { IAdvanceParentProjectHandler } from "../interfaces/IAdvanceParentProjectHandler.ts";
import type {
  IPromoteReleaseHandler,
  MergeEligibleOptionsDto,
  PromoteReleaseContextDto,
  PromoteReleaseResultDto,
} from "../interfaces/IPromoteReleaseHandler.ts";

@injectable()
export class PromoteReleaseHandler implements IPromoteReleaseHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.OidcAuthProvider)
    private readonly oidcAuth: IOidcAuthProvider,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.AdvanceParentProjectHandler)
    private readonly advanceParentHandler: IAdvanceParentProjectHandler,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
  ) {}
  private async escalateWait(
    ctx: PromoteReleaseContextDto,
    reason: string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    await this.prPresenter.setAutoReleaseGateLabel(
      ctx.pullRequest.repository,
      ctx.pullRequest.pullRequestNumber,
      false,
    );
    if (ctx.linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: ctx.pullRequest.repository,
        issueNumber: ctx.linkedIssue.issueNumber,
        status: KanbanStatus.Wait,
      });
      const locale = ctx.config.locale.getValue(),
        m = getMessages(locale);
      await this.issuePresenter.postWaitComment(
        ctx.pullRequest.repository,
        ctx.linkedIssue.issueNumber,
        m.promoteHoldWaitReason(
          ctx.pullRequest.pullRequestNumber.getValue(),
          reason,
          m.runLogSuffix(ctx.runUrl),
        ),
        locale,
        WaitReasonCategory.ReleaseHold,
      );
    }
    return ok(ErrorCode.Success, {
      outcome: "escalated_wait",
      rebased: false,
      explicitlyClosedIssue: false,
      advancedParent: false,
    });
  }
  private async finalizeMerged(
    ctx: PromoteReleaseContextDto,
    rebased: boolean,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      repo = pr.repository;
    let explicitlyClosedIssue = false,
      advancedParent = false;
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        status: KanbanStatus.Release,
      });
      if (
        this.prMergeLogic.shouldExplicitlyCloseLinkedIssueAfterMerge({
          baseBranch: pr.baseBranch,
          defaultBranch: ctx.defaultBranch,
        }) &&
        linkedIssue.state.equals(ItemStateVo.Open)
      ) {
        await this.issuePresenter.closeIssue(repo, linkedIssue.issueNumber);
        explicitlyClosedIssue = true;
      }
      const advCtx =
        ctx.parentAdvanceContext ??
        (ctx.loadParentAdvanceContext
          ? await ctx.loadParentAdvanceContext()
          : null);
      if (advCtx) {
        const adv = await this.advanceParentHandler.handle(advCtx);
        advancedParent = Boolean(
          adv.success && adv.data?.action === "opened_integration_pr",
        );
      }
    }
    return ok(ErrorCode.Success, {
      outcome: "merged",
      rebased,
      explicitlyClosedIssue,
      advancedParent,
    });
  }
  async handle(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    const promo = this.prMergeLogic.evaluateReleasePromotion({
      issueNumber:
        linkedIssue?.issueNumber ?? new IssueNumber(prNum.getValue()),
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      aiLabel: config.aiLabel,
      locale,
    });
    if (!promo.shouldPromote.getValue()) {
      if (promo.escalateToWait.getValue() && linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          status: KanbanStatus.Wait,
        });
        await this.issuePresenter.postWaitComment(
          repo,
          linkedIssue.issueNumber,
          m.promoteHoldWaitReason(
            prNum.getValue(),
            promo.reason.getValue(),
            m.runLogSuffix(ctx.runUrl),
          ),
          locale,
          WaitReasonCategory.ReleaseHold,
        );
      }
      return ok(ErrorCode.Success, {
        outcome: promo.escalateToWait.getValue() ? "escalated_wait" : "skipped",
        rebased: false,
        explicitlyClosedIssue: false,
        advancedParent: false,
      });
    }
    return this.mergeEligible(ctx);
  }
  /**
   * 昇格可否判定済みの PR をマージして Release へ進める（人間 Approve 経路と Gate 3 自動マージで共有）。
   */
  async mergeEligible(
    ctx: PromoteReleaseContextDto,
    opts: MergeEligibleOptionsDto = {},
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    const action = this.prMergeLogic.evaluateMergeConflictAction({
      mergeable: ctx.mergeable,
      mergeableState: ctx.mergeableState,
      autoRebaseOnConflict: config.guardrails.autoRebaseOnConflict,
      locale,
    });
    if (action.action === "escalate_wait")
      return this.escalateWait(ctx, action.reason);
    // rebase / AI 競合解消 / 品質ゲートは PR ヘッドのコードを実行し得るため、禁止時は直接マージのみ許可する。
    const allowRebase = opts.allowRebase !== false;
    if (!allowRebase && action.action !== "merge_direct")
      return this.escalateWait(ctx, action.reason);
    let directMergeError = "";
    if (action.action === "merge_direct") {
      try {
        await this.prPresenter.squashMerge(repo, prNum);
        return this.finalizeMerged(ctx, false);
      } catch (err) {
        directMergeError = err instanceof Error ? err.message : String(err);
        if (!allowRebase || !config.guardrails.autoRebaseOnConflict.getValue())
          return this.escalateWait(
            ctx,
            `${m.promoteDirectMergeFailedNoRebaseReason} (${directMergeError})`,
          );
      }
    }
    const withDirectError = (msg: string): string =>
      directMergeError
        ? `${msg} (direct merge error: ${directMergeError})`
        : msg;
    const baseRef = pr.baseBranch.getValue(),
      headRef = pr.headBranch.getValue();
    try {
      const author = ctx.commitAuthor ?? {
        name: "toheros-bot",
        email: "toheros-bot@users.noreply.github.com",
      };
      this.shell.run(
        `git config user.name ${shellQuote(author.name)} && git config user.email ${shellQuote(author.email)} && git fetch origin ${shellQuote(baseRef)} ${shellQuote(headRef)} && git checkout -B ${shellQuote(headRef)} ${shellQuote(`origin/${headRef}`)}`,
        { cwd: ctx.cwd },
      );
      let rebaseClean = true;
      try {
        this.shell.run(`git rebase ${shellQuote(`origin/${baseRef}`)}`, {
          cwd: ctx.cwd,
        });
      } catch {
        rebaseClean = false;
      }
      if (!rebaseClean) {
        const conflicted = this.shell
          .capture("git diff --name-only --diff-filter=U", { cwd: ctx.cwd })
          .split("\n")
          .map((f) => f.trim())
          .filter(Boolean);
        const allow = this.prMergeLogic.canAttemptAiConflictResolution({
          conflictedFiles: conflicted,
          protectedGlobs: config.guardrails.protectedGlobs,
          hasAnthropicAuth:
            ctx.hasAnthropicAuth ??
            this.oidcAuth.hasConfiguredAuth(
              undefined,
              config.anthropic?.oidc?.toPlain(),
            ),
          locale,
        });
        if (!allow.allowed) {
          try {
            this.shell.run("git rebase --abort", { cwd: ctx.cwd });
          } catch {
            /* ignore */
          }
          return this.escalateWait(ctx, withDirectError(allow.reason));
        }
        this.shell.setupPackageManager(
          {
            packageManager: config.packageManager.getValue(),
            commands: config.commands,
          },
          { cwd: ctx.cwd },
        );
        await this.claudeRepo.runAgent({
          promptFileName: "conflict-resolver.md",
          allowedTools: CLAUDE_TOOLS_AGENT_WRITE,
          maxTurns: CLAUDE_MAX_TURNS.CONFLICT_RESOLVER,
          model:
            config.anthropic?.models?.conflictResolver?.getValue() ??
            CLAUDE_DEFAULT_MODELS.conflictResolver,
          effort: config.anthropic?.efforts?.conflictResolver?.getValue(),
          maxBudgetUsd: config.anthropic?.maxBudgetUsd
            ? (config.anthropic.maxBudgetUsd.conflictResolver?.getValue() ??
              null)
            : undefined,
          oidcConfig: config.anthropic?.oidc?.toPlain(),
          cwd: ctx.cwd,
          variables: {
            PR_NUMBER: prNum.getValue(),
            BASE_BRANCH: baseRef,
            ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
            ISSUE_TITLE: linkedIssue?.title.getValue() || pr.title.getValue(),
            ISSUE_BODY: linkedIssue?.body.getValue() || "",
            CONFLICTED_FILES_LIST: conflicted
              .map((f) => `- \`${f}\``)
              .join("\n"),
            REPO_CONFIG_JSON:
              this.configLogic.buildPromptRepoConfigJson(config),
            OUTPUT_LANGUAGE: config.language.getValue(),
          },
        });
        const readFn =
          ctx.readWorkspaceFile ?? ((p: string) => readFileSync(p, "utf8"));
        for (const f of conflicted)
          if (this.prMergeLogic.hasUnresolvedConflictMarkers(readFn(f)))
            throw new Error(`Unresolved conflict markers in "${f}".`);
        this.shell.run("git add -A && GIT_EDITOR=true git rebase --continue", {
          cwd: ctx.cwd,
        });
      } else
        this.shell.setupPackageManager(
          {
            packageManager: config.packageManager.getValue(),
            commands: config.commands,
          },
          { cwd: ctx.cwd },
        );
      this.shell.runQualityGates(config.commands, { cwd: ctx.cwd });
      const gr = this.diffGuardrailLogic.evaluate({
        numstatOutput: this.shell.capture(
          `git diff --numstat ${shellQuote(`origin/${baseRef}...HEAD`)}`,
          { cwd: ctx.cwd },
        ),
        rawDiffOutput: this.shell.capture(
          `git diff ${shellQuote(`origin/${baseRef}...HEAD`)}`,
          { cwd: ctx.cwd },
        ),
        guardrails: config.guardrails,
      });
      if (!gr.passed.getValue())
        throw new Error(
          `Post-rebase diff violated guardrails: ${gr.violations.map((v) => v.getValue()).join("; ")}`,
        );
      this.prPresenter.pushBranch(pr.headBranch, {
        forceWithLease: true,
        cwd: ctx.cwd,
      });
      await this.prPresenter.squashMerge(repo, prNum);
      if (linkedIssue)
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          m.promoteAutoRebaseMergedComment(prNum.getValue(), baseRef),
        );
      return this.finalizeMerged(ctx, true);
    } catch (err) {
      try {
        this.shell.run("git rebase --abort", { cwd: ctx.cwd });
      } catch {
        /* ignore */
      }
      return this.escalateWait(
        ctx,
        withDirectError(err instanceof Error ? err.message : String(err)),
      );
    }
  }
}
