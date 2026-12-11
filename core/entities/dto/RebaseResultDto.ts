import type { BranchName, CommitSha, FlagVo, TextVo } from "../vo/index.ts";

/** Result of rebasing a work branch onto its base. */
export interface RebaseResultDto {
  readonly branch: BranchName;
  readonly headSha: CommitSha;
  readonly rebased: FlagVo;
  readonly conflictedFiles: readonly TextVo[];
}
