import type { AiLoopConfigDto, IssueContextDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { BranchName, IssueNumber, LabelName, PullRequestNumber } from "../../../core/entities/vo/index.ts";
import type { IssueCommentInputDto, IssueEventInputDto } from "../../logic/interfaces/IKanbanLogic.ts";
export type ImplementContextDto = { readonly issue: IssueContextDto; readonly config: AiLoopConfigDto; readonly defaultBranch: BranchName; readonly parentIssueNumber?: IssueNumber | null; readonly parentLabels?: readonly (LabelName | string)[]; readonly parentEvents?: readonly IssueEventInputDto[]; readonly projectBranchExists?: boolean; readonly issueComments?: readonly IssueCommentInputDto[]; readonly commitAuthor?: { readonly name: string; readonly email: string }; readonly runUrl?: string; readonly cwd?: string; readonly repoRoot?: string; readonly reloadIssueBody?: () => Promise<string> };
export type ImplementResultDto = { readonly outcome: "skipped" | "escalated_wait" | "implemented"; readonly pullRequestNumber: PullRequestNumber | null; readonly workingBranch: BranchName | null; readonly baseBranch: BranchName | null };
export interface IImplementHandler { handle(context: ImplementContextDto): Promise<LogicResult<ImplementResultDto>>; }
