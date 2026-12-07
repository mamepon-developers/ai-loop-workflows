import type { DecomposeProjectContextDto } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { DeployAndDiscoverContextDto } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { EvaluateGateContextDto } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type { ImplementContextDto } from "../../handler/interfaces/IImplementHandler.ts";
import type { PromoteReleaseContextDto } from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { ReconcileKanbanContextDto } from "../../handler/interfaces/IReconcileKanbanHandler.ts";
import type { ResolveCacheContextDto } from "../../handler/interfaces/IResolveCacheHandler.ts";
import type { RevisePrContextDto } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { SyncKanbanContextDto } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { WriteSpecContextDto } from "../../handler/interfaces/IWriteSpecHandler.ts";

export interface IGitHubContextLoader {
  loadSyncKanbanContext(): Promise<SyncKanbanContextDto>;
  loadReconcileKanbanContext(): Promise<ReconcileKanbanContextDto>;
  loadResolveCacheContext(): Promise<ResolveCacheContextDto>;
  loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto>;
  loadWriteSpecContext(): Promise<WriteSpecContextDto>;
  loadImplementContext(): Promise<ImplementContextDto>;
  loadEvaluateGateContext(): Promise<EvaluateGateContextDto>;
  loadRevisePrContext(): Promise<RevisePrContextDto>;
  loadPromoteReleaseContext(): Promise<PromoteReleaseContextDto>;
  loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto>;
}
