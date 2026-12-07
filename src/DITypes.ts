/** InversifyJS DI service identifiers (`Symbol.for(...)`), extended across subsequent layer steps. */
export const DI_TYPES = {
  TemplateRenderer: Symbol.for("DI.TemplateRenderer"), GitHubHttpClient: Symbol.for("DI.GitHubHttpClient"),
  ShellExecutor: Symbol.for("DI.ShellExecutor"), ClaudeProcessRunner: Symbol.for("DI.ClaudeProcessRunner"),
  ConfigLogic: Symbol.for("DI.ConfigLogic"), BranchLogic: Symbol.for("DI.BranchLogic"),
  CacheLogic: Symbol.for("DI.CacheLogic"), DiffGuardrailLogic: Symbol.for("DI.DiffGuardrailLogic"),
  RiskLogic: Symbol.for("DI.RiskLogic"), KanbanLogic: Symbol.for("DI.KanbanLogic"),
  ProjectLogic: Symbol.for("DI.ProjectLogic"), PrMergeLogic: Symbol.for("DI.PrMergeLogic"),
  OidcAuthProvider: Symbol.for("DI.OidcAuthProvider"), ClaudeRepository: Symbol.for("DI.ClaudeRepository"),
} as const;
