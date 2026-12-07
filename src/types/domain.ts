export type KanbanStatusKey =
  | "project"
  | "backlog"
  | "ready"
  | "inprogress"
  | "inreview"
  | "release"
  | "done"
  | "wait";

export type RiskLevel = "Low" | "Medium" | "High";

export interface RiskMatrixRow {
  Low: boolean;
  Medium: boolean;
  High: boolean;
}

export interface RiskMatrixConfig {
  Low: RiskMatrixRow;
  Medium: RiskMatrixRow;
  High: RiskMatrixRow;
}

export interface PartialRiskMatrixConfig {
  Low?: Partial<RiskMatrixRow>;
  Medium?: Partial<RiskMatrixRow>;
  High?: Partial<RiskMatrixRow>;
}

export interface Gate1GuardrailConfig {
  enabled: boolean;
  requireRiskLabels: boolean;
  /** 関門①（実装前の見積もり）の変更行数上限。`null` は上限なし。常に関門② 以下に正規化される。 */
  maxChangedLines: number | null;
}

export interface Gate2GuardrailConfig {
  enabled: boolean;
  checkRiskMatrix: boolean;
  checkSpecAlignment: boolean;
  /** 関門②（PR 作成後の実差分）の変更行数上限。`null` は上限なし。 */
  maxChangedLines: number | null;
}

export interface BoardFieldsConfig {
  status: string;
  impact: string;
  severity: string;
}

export interface BoardStatusesConfig {
  project: string;
  backlog: string;
  ready: string;
  inprogress: string;
  inreview: string;
  release: string;
  done: string;
  wait: string;
}

export type KanbanReconcileMode =
  | "board-wins"
  | "label-wins"
  | "latest-wins";

export interface BoardConfig {
  owner: string;
  projectNumber: number | null;
  reconcileMode: KanbanReconcileMode;
  fields: BoardFieldsConfig;
  statuses: BoardStatusesConfig;
}

export interface RepoCommandsConfig {
  install: string;
  lint: string;
  typecheck: string;
  build: string;
  test: string;
  smokeTest: string;
}

export interface GuardrailsConfig {
  riskMatrix: RiskMatrixConfig;
  gate1: Gate1GuardrailConfig;
  gate2: Gate2GuardrailConfig;
  maxChangedFiles: number | null;
  maxChangedLines: number | null;
  maxReviewIterations: number;
  autoRebaseOnConflict: boolean;
  protectedGlobs: string[];
  forbidTestDeletion: boolean;
}

export interface PartialGuardrailsConfig {
  riskMatrix?: PartialRiskMatrixConfig;
  gate1?: Partial<Gate1GuardrailConfig>;
  gate2?: Partial<Gate2GuardrailConfig>;
  maxChangedFiles?: number | null;
  maxChangedLines?: number | null;
  maxReviewIterations?: number;
  autoRebaseOnConflict?: boolean;
  protectedGlobs?: string[];
  forbidTestDeletion?: boolean;
}

export interface LoopConfig {
  enabled: boolean;
  maxOpenAiBacklogIssues: number;
  focusAreas: string[];
}

export interface AnthropicOidcConfig {
  federationRuleId: string;
  organizationId: string;
  serviceAccountId: string;
  workspaceId: string;
  audience: string;
}

export interface BranchNamingConfig {
  projectBase: string;
  issue: string;
  childIssue: string;
}

export interface PullRequestTemplateConfig {
  titleTemplate: string;
  bodyTemplatePath: string;
}

export interface PullRequestTemplatesConfig {
  issue: PullRequestTemplateConfig;
  projectIntegration: PullRequestTemplateConfig;
}

export type PartialBranchNamingConfig = Partial<BranchNamingConfig>;

export type PartialPullRequestTemplateConfig = Partial<PullRequestTemplateConfig>;

export interface PartialPullRequestTemplatesConfig {
  issue?: PartialPullRequestTemplateConfig;
  projectIntegration?: PartialPullRequestTemplateConfig;
}

export interface AiLoopConfig {
  aiLabel: string;
  language: string;
  anthropic: {
    oidc: AnthropicOidcConfig;
  };
  board: BoardConfig;
  nodeVersion: string;
  packageManager: string;
  commands: RepoCommandsConfig;
  guardrails: GuardrailsConfig;
  reviewers: string[];
  loop: LoopConfig;
  branches: BranchNamingConfig;
  pullRequest: PullRequestTemplatesConfig;
}

export interface PartialBoardConfig {
  owner?: string;
  projectNumber?: number | null;
  reconcileMode?: KanbanReconcileMode;
  fields?: Partial<BoardFieldsConfig>;
  statuses?: Partial<BoardStatusesConfig>;
}

export interface PartialAiLoopConfig {
  aiLabel?: string;
  language?: string;
  anthropic?: {
    oidc?: Partial<AnthropicOidcConfig>;
  };
  board?: PartialBoardConfig;
  nodeVersion?: string;
  packageManager?: string;
  commands?: Partial<RepoCommandsConfig>;
  guardrails?: PartialGuardrailsConfig;
  reviewers?: string[];
  loop?: Partial<LoopConfig>;
  branches?: PartialBranchNamingConfig;
  pullRequest?: PartialPullRequestTemplatesConfig;
}

export interface DiffFileStat {
  filePath: string;
  added: number;
  deleted: number;
}

export interface GuardrailEvaluationResult {
  passed: boolean;
  changedFilesCount: number;
  totalLinesChanged: number;
  changedFiles: string[];
  violations: string[];
}

export interface SpecWriterOutput {
  impact?: string;
  severity?: string;
  needs_human_decision?: boolean;
  decision_reason?: string;
  overview?: string;
  investigation?: string;
  acceptance_criteria?: string;
  test_plan?: string;
  risk_rationale?: string;
  spec_markdown?: string;
}

export interface ChecklistItem {
  index: number;
  text: string;
  details: string;
}

export interface AcceptanceCheckOutput {
  verified_indices?: number[];
  unmet_required_indices?: number[];
  summary?: string;
}

export interface RevisionReplyItem {
  comment_id: number;
  reply: string;
}

export interface RevisionSummaryOutput {
  summary?: string;
  replies?: RevisionReplyItem[];
}

export interface AiJudgeOutput {
  impact?: string;
  severity?: string;
  spec_aligned?: boolean;
  reason?: string;
}

export interface IssueDiscoveryOutput {
  title?: string;
}

export interface EligibilityDecision {
  eligible: boolean;
  skipWithoutEscalation: boolean;
  nextStatusOnReject: "wait" | null;
  reason: string;
}

export interface ReviewGateVerdict {
  eligible: boolean;
  nextIssueStatusKey: "inreview" | "wait";
  impact: RiskLevel;
  severity: RiskLevel;
  specAligned: boolean;
  hardPassed: boolean;
  verdictHeader: string;
  nextStepGuide: string;
}

export interface ReleasePromotionDecision {
  shouldPromote: boolean;
  escalateToWait: boolean;
  reason: string;
}

export interface DiscoveryQuotaDecision {
  shouldDiscover: boolean;
  reason: string;
}

export interface GitHubLabelObject {
  name: string;
}

export type GitHubLabel = string | GitHubLabelObject;

export interface GitHubIssueEvent {
  id: number;
  event: string;
  created_at?: string;
  label?: {
    name?: string;
  };
}

export interface GitHubComment {
  id: number;
  html_url?: string;
  body?: string | null;
  created_at?: string;
  user?: {
    login?: string;
    type?: string;
  };
}

export interface GitHubSubIssuesSummary {
  total?: number;
  completed?: number;
  percent_completed?: number;
}

export interface GitHubIssue {
  id?: number;
  number: number;
  node_id: string;
  title: string;
  body: string | null;
  state: string;
  html_url?: string;
  labels: GitHubLabel[];
  pull_request?: unknown;
  sub_issues_summary?: GitHubSubIssuesSummary | null;
  parent_issue_url?: string | null;
}

export interface RelatedIssueSummary {
  id?: number;
  number: number;
  nodeId?: string;
  title?: string;
  state: string;
  labels: string[];
}

export interface ParentProjectSnapshot {
  parent: RelatedIssueSummary;
  subIssues: RelatedIssueSummary[];
}

export interface ProjectChildSpecItem {
  title?: string;
  ai_eligible?: boolean;
  impact?: string;
  severity?: string;
  overview?: string;
  investigation?: string;
  acceptance_criteria?: string;
  test_plan?: string;
  risk_rationale?: string;
}

export interface ProjectDecomposerOutput {
  needs_human_decision?: boolean;
  decision_reason?: string;
  decomposition_summary?: string;
  tasks?: ProjectChildSpecItem[];
}

export interface ProjectDecompositionEligibility {
  eligible: boolean;
  skipWithoutEscalation: boolean;
  reason: string;
}

export interface SpecWriteEligibility {
  eligible: boolean;
  effectiveStatusKey: KanbanStatusKey | "";
  reason: string;
}

export interface SpecWriterEligibility {
  eligible: boolean;
  syncProjectBoard: boolean;
  syncBacklogIfUnlabeled: boolean;
  reason: string;
}

export interface ParentProjectCompletionDecision {
  shouldComplete: boolean;
  reason: string;
}

export interface ImplementationBaseBranchDecision {
  baseBranch: string;
  isProjectBranch: boolean;
  reason: string;
}

export type ProjectIntegrationAction =
  | "skip_no_integration_branch"
  | "open_integration_pr"
  | "already_open";

export interface ProjectIntegrationActionDecision {
  action: ProjectIntegrationAction;
  reason: string;
}

export interface GitHubPullRequest {
  number: number;
  title: string;
  body: string | null;
  state: string;
  mergeable?: boolean | null;
  mergeable_state?: string;
  labels: GitHubLabel[];
  base: { ref: string };
  head: { ref: string; sha?: string };
}

export type MergeConflictAction =
  | "merge_direct"
  | "rebase_and_merge"
  | "escalate_wait";

export interface MergeConflictActionDecision {
  action: MergeConflictAction;
  reason: string;
}

export interface GitHubPullRequestReview {
  id: number;
  state: string;
  body: string | null;
  submitted_at?: string;
  html_url?: string;
  user?: {
    login?: string;
    type?: string;
  };
}

export interface GitHubPullRequestReviewComment {
  id: number;
  pull_request_review_id?: number | null;
  in_reply_to_id?: number | null;
  path: string;
  line?: number | null;
  original_line?: number | null;
  diff_hunk?: string;
  body: string;
  created_at?: string;
  user?: {
    login?: string;
    type?: string;
  };
}

export interface ReviewRevisionDecision {
  shouldRevise: boolean;
  escalateToWait: boolean;
  iteration: number;
  maxIterations: number;
  reason: string;
}

export interface KanbanSyncParams {
  repo: string;
  issueNumber: number;
  board: BoardConfig;
  projectNumberOverride?: string | number;
  statusKey?: KanbanStatusKey | "";
  impact?: RiskLevel | "";
  severity?: RiskLevel | "";
}

export interface KanbanSyncResult {
  issue: GitHubIssue;
  projectItemId: string | null;
}

export interface KanbanSyncIntent {
  shouldSync: boolean;
  statusKey: KanbanStatusKey | "";
  impact: RiskLevel | "";
  severity: RiskLevel | "";
  reason: string;
}

export interface BoardIssueSnapshot {
  itemId: string;
  issueNumber: number;
  issueNodeId: string;
  issueTitle: string;
  issueState: string;
  labels: string[];
  boardStatusOptionName: string;
  boardStatusUpdatedAt?: string;
}

export type KanbanDriftDirection = "none" | "board_to_label" | "label_to_board";

export interface KanbanDriftDecision {
  issueNumber: number;
  direction: KanbanDriftDirection;
  targetStatusKey: KanbanStatusKey | "";
  issueStatusKey: KanbanStatusKey | "";
  boardStatusKey: KanbanStatusKey | "";
  reason: string;
}
