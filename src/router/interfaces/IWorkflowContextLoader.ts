import type { PatchArtifactDto } from "../../../core/entities/dto/index.ts";
import type { AutoMergeGate3ContextDto } from "../../handler/interfaces/IAutoMergeGate3Handler.ts";
import type { DecomposeProjectContextDto } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { DeployAndDiscoverContextDto } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { EvaluateGateContextDto } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type {
  ImplementContextDto,
  ImplementPrepareDto,
  ImplementThinkOutputDto,
} from "../../handler/interfaces/IImplementHandler.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleasePrepareDto,
} from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { ResolveCacheContextDto } from "../../handler/interfaces/IResolveCacheHandler.ts";
import type {
  RevisePrContextDto,
  RevisePrPrepareDto,
} from "../../handler/interfaces/IRevisePrHandler.ts";
import type { SyncKanbanContextDto } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { WriteSpecContextDto } from "../../handler/interfaces/IWriteSpecHandler.ts";

export type ImplementThinkStageInputDto = {
  readonly context: ImplementContextDto;
  readonly prepared: ImplementPrepareDto;
};

export type ImplementApplyStageInputDto = {
  readonly context: ImplementContextDto;
  readonly prepared: ImplementPrepareDto;
  readonly thought: ImplementThinkOutputDto | null;
  readonly thinkFailedReason?: string | null;
};

export type RevisePrThinkStageInputDto = {
  readonly context: RevisePrContextDto;
  readonly prepared: RevisePrPrepareDto;
};

export type RevisePrApplyStageInputDto = {
  readonly context: RevisePrContextDto;
  readonly prepared: RevisePrPrepareDto;
  readonly patch: PatchArtifactDto | null;
  readonly thinkFailedReason?: string | null;
};

export type PromoteReleaseThinkStageInputDto = {
  readonly context: PromoteReleaseContextDto;
  readonly prepared: PromoteReleasePrepareDto;
};

export type PromoteReleaseApplyStageInputDto = {
  readonly context: PromoteReleaseContextDto;
  readonly prepared: PromoteReleasePrepareDto;
  readonly patch: PatchArtifactDto | null;
  readonly thinkFailedReason?: string | null;
};

export interface IWorkflowContextLoader {
  loadSyncKanbanContext(): Promise<SyncKanbanContextDto>;
  loadResolveCacheContext(): Promise<ResolveCacheContextDto>;
  loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto>;
  loadWriteSpecContext(): Promise<WriteSpecContextDto>;
  loadImplementContext(): Promise<ImplementContextDto>;
  loadImplementThinkInput(): Promise<ImplementThinkStageInputDto>;
  loadImplementApplyInput(): Promise<ImplementApplyStageInputDto>;
  loadEvaluateGateContext(): Promise<EvaluateGateContextDto>;
  loadRevisePrContext(): Promise<RevisePrContextDto>;
  loadRevisePrThinkInput(): Promise<RevisePrThinkStageInputDto>;
  loadRevisePrApplyInput(): Promise<RevisePrApplyStageInputDto>;
  loadPromoteReleaseContext(): Promise<PromoteReleaseContextDto>;
  loadPromoteReleaseThinkInput(): Promise<PromoteReleaseThinkStageInputDto>;
  loadPromoteReleaseApplyInput(): Promise<PromoteReleaseApplyStageInputDto>;
  loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto>;
  loadAutoMergeGate3Context(): Promise<AutoMergeGate3ContextDto>;
  /** `labeled` 起動イベントのラベル名・付与者が信頼できなければ拒否理由を返す（許可なら null）。 */
  rejectUntrustedLabelTrigger(): Promise<string | null>;
  /** レビュー起動イベントの投稿者が信頼済みでなければ拒否理由を返す（それ以外は null）。 */
  rejectUntrustedReviewTrigger(): string | null;
}
