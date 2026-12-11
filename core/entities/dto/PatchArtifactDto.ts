import type { CommitSha, TextVo } from "../vo/index.ts";

/** File mode change contained in a patch. */
export interface PatchModeChangeDto {
  readonly path: TextVo;
  readonly oldMode: TextVo;
  readonly newMode: TextVo;
}

/** Patch produced by Think and handed to Apply. */
export interface PatchArtifactDto {
  readonly baseSha: CommitSha;
  readonly patch: TextVo;
  readonly changedFiles: readonly TextVo[];
  readonly modeChanges: readonly PatchModeChangeDto[];
}

/** Serializes a `PatchArtifactDto` (plus optional extra metadata) into JSON for artifact persistence. */
export function serializePatchArtifact(
  artifact: PatchArtifactDto,
  extra: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify({
    baseSha: artifact.baseSha.getValue(),
    patch: artifact.patch.getValue(),
    changedFiles: artifact.changedFiles.map((f) => f.getValue()),
    modeChanges: artifact.modeChanges.map((m) => ({
      path: m.path.getValue(),
      oldMode: m.oldMode.getValue(),
      newMode: m.newMode.getValue(),
    })),
    ...extra,
  });
}
