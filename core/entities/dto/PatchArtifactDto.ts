import type { CommitSha } from "../vo/index.ts";

/** File mode change contained in a patch. */
export interface PatchModeChangeDto {
  readonly path: string;
  readonly oldMode: string;
  readonly newMode: string;
}

/** Patch produced by Think and handed to Apply. */
export interface PatchArtifactDto {
  readonly baseSha: CommitSha;
  readonly patch: string;
  readonly changedFiles: readonly string[];
  readonly modeChanges: readonly PatchModeChangeDto[];
}
