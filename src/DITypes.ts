/** InversifyJS DI service identifiers (`Symbol.for(...)`), extended across subsequent layer steps. */
export const DI_TYPES = {
  TemplateRenderer: Symbol.for("DI.TemplateRenderer"), GitHubHttpClient: Symbol.for("DI.GitHubHttpClient"),
  ShellExecutor: Symbol.for("DI.ShellExecutor"), ClaudeProcessRunner: Symbol.for("DI.ClaudeProcessRunner"), ActionOutputPath: Symbol.for("DI.ActionOutputPath"),
  ConfigLogic: Symbol.for("DI.ConfigLogic"), BranchLogic: Symbol.for("DI.BranchLogic"),
  CacheLogic: Symbol.for("DI.CacheLogic"), DiffGuardrailLogic: Symbol.for("DI.DiffGuardrailLogic"),
  RiskLogic: Symbol.for("DI.RiskLogic"), KanbanLogic: Symbol.for("DI.KanbanLogic"),
  ProjectLogic: Symbol.for("DI.ProjectLogic"), PrMergeLogic: Symbol.for("DI.PrMergeLogic"),
  OidcAuthProvider: Symbol.for("DI.OidcAuthProvider"), ClaudeRepository: Symbol.for("DI.ClaudeRepository"),
  IssuePresenter: Symbol.for("DI.IssuePresenter"), PullRequestPresenter: Symbol.for("DI.PullRequestPresenter"),
  KanbanPresenter: Symbol.for("DI.KanbanPresenter"), ActionOutputPresenter: Symbol.for("DI.ActionOutputPresenter"),
  AdvanceParentProjectHandler: Symbol.for("DI.AdvanceParentProjectHandler"), SyncKanbanHandler: Symbol.for("DI.SyncKanbanHandler"),
  ReconcileKanbanHandler: Symbol.for("DI.ReconcileKanbanHandler"), ResolveCacheHandler: Symbol.for("DI.ResolveCacheHandler"),
  DecomposeProjectHandler: Symbol.for("DI.DecomposeProjectHandler"), WriteSpecHandler: Symbol.for("DI.WriteSpecHandler"),
  EvaluateGateHandler: Symbol.for("DI.EvaluateGateHandler"),
  ImplementHandler: Symbol.for("DI.ImplementHandler"), RevisePrHandler: Symbol.for("DI.RevisePrHandler"),
  PromoteReleaseHandler: Symbol.for("DI.PromoteReleaseHandler"), DeployAndDiscoverHandler: Symbol.for("DI.DeployAndDiscoverHandler"),
  ProcessEnv: Symbol.for("DI.ProcessEnv"), GitHubContextLoader: Symbol.for("DI.GitHubContextLoader"), WorkflowRouter: Symbol.for("DI.WorkflowRouter"),
} as const;
