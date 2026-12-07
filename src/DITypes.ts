/** InversifyJS DI service identifiers (`Symbol.for(...)`), extended across subsequent layer steps. */
export const DI_TYPES = {
  ConfigLogic: Symbol.for("DI.ConfigLogic"),
  BranchLogic: Symbol.for("DI.BranchLogic"),
  CacheLogic: Symbol.for("DI.CacheLogic"),
  DiffGuardrailLogic: Symbol.for("DI.DiffGuardrailLogic"),
  RiskLogic: Symbol.for("DI.RiskLogic"), KanbanLogic: Symbol.for("DI.KanbanLogic"),
  ProjectLogic: Symbol.for("DI.ProjectLogic"), PrMergeLogic: Symbol.for("DI.PrMergeLogic"),
} as const;
