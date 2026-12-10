import type { BranchName, CommitSha } from "../vo/index.ts";

/** Result of rebasing a work branch onto its base. */
export interface RebaseResultDto {
  readonly branch: BranchName;
  readonly headSha: CommitSha;
  readonly rebased: boolean;
  readonly conflictedFiles: readonly string[];
}
