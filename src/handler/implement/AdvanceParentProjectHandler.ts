import { inject, injectable } from "inversify";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IProjectLogic } from "../../logic/interfaces/IProjectLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type {
  AdvanceParentProjectContextDto,
  AdvanceParentProjectResultDto,
  IAdvanceParentProjectHandler,
} from "../interfaces/IAdvanceParentProjectHandler.ts";

@injectable()
export class AdvanceParentProjectHandler
  implements IAdvanceParentProjectHandler
{
  constructor(
    @inject(DI_TYPES.ProjectLogic) private readonly projectLogic: IProjectLogic,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
  ) {}

  async handle(
    ctx: AdvanceParentProjectContextDto,
  ): Promise<LogicResult<AdvanceParentProjectResultDto>> {
    if (!ctx.hierarchy)
      return ok(ErrorCode.Success, {
        action: "no_parent",
        integrationPrNumber: null,
      });
    const { parent, subIssues, integrationBranch } = ctx.hierarchy;
    const completion = this.projectLogic.evaluateParentProjectCompletion({
      parentState: parent.state,
      parentLabels: parent.labels,
      parentEvents: ctx.parentEvents,
      parentBoardStatusOptionName: ctx.parentBoardStatusOptionName,
      statuses: ctx.config.board.statuses,
      subIssues: subIssues.map((s) => ({
        issueNumber: s.issueNumber,
        labels: s.labels,
      })),
    });
    if (!completion.shouldComplete)
      return ok(ErrorCode.Success, {
        action: "not_ready",
        integrationPrNumber: null,
      });

    const expectedBranch = this.projectLogic.buildProjectBaseBranch(
      parent.issueNumber,
      ctx.config.branches.projectBase,
    );
    const projectBranchExists =
      integrationBranch?.equals(expectedBranch) ?? false;
    const decision = this.projectLogic.evaluateProjectIntegrationAction({
      projectBranchExists,
      existingIntegrationPrNumber: ctx.existingIntegrationPrNumber,
    });

    if (decision.action === "skip_no_integration_branch") {
      return ok(ErrorCode.Success, {
        action: "skip_no_integration_branch",
        integrationPrNumber: null,
      });
    }
    if (decision.action === "already_open") {
      const prNum = ctx.existingIntegrationPrNumber ?? null,
        placeholder = this.issuePresenter.formatProjectIntegrationPrLine();
      const isPending =
        !parent.body.includes("<!-- ai-loop:project-integration-pr -->") ||
        parent.body.includes(placeholder);
      if (prNum && isPending) {
        const nextBody = this.issuePresenter.upsertProjectIntegrationPrLine(
          parent.body,
          { number: prNum.getValue() },
        );
        if (nextBody !== parent.body)
          await this.issuePresenter.updateIssueBody(
            ctx.repository,
            parent.issueNumber,
            nextBody,
          );
      }
      return ok(ErrorCode.Success, {
        action: "already_open",
        integrationPrNumber: prNum,
      });
    }

    const rendered = this.prPresenter.renderProjectIntegrationPr({
      parentIssueNumber: parent.issueNumber,
      parentTitle: parent.title,
      parentBody: parent.body,
      subIssues: subIssues.map((s) => ({
        number: s.issueNumber.getValue(),
        title: s.title,
      })),
      headBranch: expectedBranch,
      baseBranch: ctx.defaultBranch,
      template: ctx.config.pullRequest.projectIntegration,
      repoRoot: ctx.repoRoot,
    });
    const pr = await this.prPresenter.createOrUpdatePullRequest(
      ctx.repository,
      {
        headBranch: expectedBranch,
        baseBranch: ctx.defaultBranch,
        title: rendered.title,
        body: rendered.body,
        skipExistingLookup: true,
      },
    );
    if (pr.created === false) {
      const placeholder = this.issuePresenter.formatProjectIntegrationPrLine();
      if (
        !parent.body.includes("<!-- ai-loop:project-integration-pr -->") ||
        parent.body.includes(placeholder)
      ) {
        const nextBody = this.issuePresenter.upsertProjectIntegrationPrLine(
          parent.body,
          {
            number: pr.pullRequestNumber.getValue(),
            htmlUrl: pr.htmlUrl || null,
          },
        );
        if (nextBody !== parent.body)
          await this.issuePresenter.updateIssueBody(
            ctx.repository,
            parent.issueNumber,
            nextBody,
          );
      }
      return ok(ErrorCode.Success, {
        action: "already_open",
        integrationPrNumber: pr.pullRequestNumber,
      });
    }
    if (ctx.config.reviewers.length > 0)
      await this.prPresenter.requestReviewers(
        ctx.repository,
        pr.pullRequestNumber,
        ctx.config.reviewers,
      );
    const nextBody = this.issuePresenter.upsertProjectIntegrationPrLine(
      parent.body,
      { number: pr.pullRequestNumber.getValue(), htmlUrl: pr.htmlUrl },
    );
    if (nextBody !== parent.body)
      await this.issuePresenter.updateIssueBody(
        ctx.repository,
        parent.issueNumber,
        nextBody,
      );
    await this.issuePresenter.postComment(
      ctx.repository,
      parent.issueNumber,
      `🔀 **統合 PR を作成しました**: 全子 Issue が \`Release\` に到達したため、統合 PR ${pr.htmlUrl || `#${pr.pullRequestNumber.getValue()}`}（\`${expectedBranch.getValue()}\` → \`${ctx.defaultBranch.getValue()}\`）を作成しました。人間のレビュー・マージ後に本 Project Issue は自動でクローズされ \`Done\` へ移動します。`,
    );
    return ok(ErrorCode.Success, {
      action: "opened_integration_pr",
      integrationPrNumber: pr.pullRequestNumber,
    });
  }
}
