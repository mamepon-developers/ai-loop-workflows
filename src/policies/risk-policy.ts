import {
  DEFAULT_RISK_MATRIX,
  normalizeMaxReviewIterations,
  normalizeRiskMatrix,
} from "../core/config-loader.ts";
import {
  AUTOMATED_SYSTEM_COMMENT_PREFIXES,
  BOT_LOGIN_SUFFIX,
  DEFAULT_AI_LABEL,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  DEFAULT_KANBAN_RECONCILE_MODE,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  GITHUB_BOT_USER_TYPE,
  ISSUE_EVENT_CLOSED,
  ISSUE_EVENT_LABELED,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_HUMAN_DECISION_REQUIRED,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  MAX_INLINE_DIFF_HUNK_CHARS,
  MAX_ISSUE_COMMENTS_CONTEXT_CHARS,
  MAX_REVISION_SUMMARY_CHARS,
  MAX_SINGLE_ISSUE_COMMENT_CHARS,
  PR_MERGEABLE_STATE_BEHIND,
  PR_MERGEABLE_STATE_DIRTY,
  PR_STATE_OPEN,
  PROJECT_DECOMPOSED_MARKER as PROJECT_DECOMPOSED_MARKER_CONST,
  RECONCILE_IN_FLIGHT_GRACE_MS,
  REVIEW_STATE_CHANGES_REQUESTED,
  REVISION_SUMMARY_COMMENT_MARKER,
  SPEC_GENERATED_MARKER as SPEC_GENERATED_MARKER_CONST,
} from "../core/constants.ts";
import type {
  AiJudgeOutput,
  BoardStatusesConfig,
  DiscoveryQuotaDecision,
  EligibilityDecision,
  Gate1GuardrailConfig,
  Gate2GuardrailConfig,
  GitHubComment,
  GitHubIssueEvent,
  GitHubPullRequestReview,
  GitHubPullRequestReviewComment,
  GuardrailEvaluationResult,
  ImplementationBaseBranchDecision,
  KanbanDriftDecision,
  KanbanReconcileMode,
  KanbanStatusKey,
  KanbanSyncIntent,
  LoopConfig,
  MergeConflictActionDecision,
  ParentProjectCompletionDecision,
  PartialBranchNamingConfig,
  PartialRiskMatrixConfig,
  ProjectChildSpecItem,
  ProjectDecompositionEligibility,
  ProjectIntegrationActionDecision,
  RelatedIssueSummary,
  ReleasePromotionDecision,
  ReviewGateVerdict,
  ReviewRevisionDecision,
  RevisionReplyItem,
  RiskLevel,
  RiskMatrixConfig,
  SpecWriteEligibility,
  SpecWriterEligibility,
  SpecWriterOutput,
} from "../types/domain.ts";
import {
  expandBranchNamePattern,
  normalizeBranchNamePattern,
} from "./branch-naming-policy.ts";
import { matchesAnyGlob } from "./diff-guardrail-policy.ts";

export const SPEC_GENERATED_MARKER = SPEC_GENERATED_MARKER_CONST;
export const PROJECT_DECOMPOSED_MARKER = PROJECT_DECOMPOSED_MARKER_CONST;

export function normalizeRiskLevel(
  level: string | undefined | null,
  fallback: RiskLevel = "Medium",
): RiskLevel {
  const val = String(level ?? "").trim().toLowerCase();
  if (val === "low") return "Low";
  if (val === "medium") return "Medium";
  if (val === "high") return "High";
  return fallback;
}

export function hasSpecMarker(issueBody: string | null | undefined): boolean {
  return String(issueBody ?? "").includes(SPEC_GENERATED_MARKER);
}

export function hasProjectDecomposedMarker(
  issueBody: string | null | undefined,
): boolean {
  return String(issueBody ?? "").includes(PROJECT_DECOMPOSED_MARKER);
}

export function hasAiLabel(
  labelNames: string[] = [],
  aiLabel: string = DEFAULT_AI_LABEL,
): boolean {
  const target = String(aiLabel || DEFAULT_AI_LABEL).trim().toLowerCase();
  return labelNames.some((l) => String(l).trim().toLowerCase() === target);
}

/**
 * Returns true when the Issue still carries the `human-decision-required` label
 * (case-insensitive, surrounding whitespace ignored; consistent with `hasAiLabel`).
 */
export function hasHumanDecisionRequiredLabel(labelNames: string[] = []): boolean {
  return hasAiLabel(labelNames, LABEL_HUMAN_DECISION_REQUIRED);
}

const RISK_LEVEL_ORDER: readonly RiskLevel[] = ["Low", "Medium", "High"];

/**
 * Evaluates the configurable 3x3 Impact x Severity Risk Matrix.
 * Defaults to allowing `(Low, Low)`, `(Low, Medium)`, and `(Medium, Low)`.
 */
export function isAiAllowedRiskMatrix(
  impact: RiskLevel | null | undefined,
  severity: RiskLevel | null | undefined,
  riskMatrix: PartialRiskMatrixConfig | RiskMatrixConfig = DEFAULT_RISK_MATRIX,
): boolean {
  if (!impact || !severity) return false;
  const matrix = normalizeRiskMatrix(riskMatrix);
  return Boolean(matrix[impact]?.[severity]);
}

/**
 * Formats all allowed `(Impact, Severity)` cells in `riskMatrix` for human-readable
 * comments and LLM prompts (e.g. "`Low × Low`・`Low × Medium`・`Medium × Low`").
 */
export function formatAllowedRiskCells(
  riskMatrix: PartialRiskMatrixConfig | RiskMatrixConfig = DEFAULT_RISK_MATRIX,
): string {
  const matrix = normalizeRiskMatrix(riskMatrix);
  const cells: string[] = [];
  for (const imp of RISK_LEVEL_ORDER) {
    for (const sev of RISK_LEVEL_ORDER) {
      if (matrix[imp][sev]) {
        cells.push(`\`${imp} × ${sev}\``);
      }
    }
  }
  return cells.length > 0 ? cells.join("・") : "なし（すべて人間判断）";
}

export function extractRiskLevelsFromLabels(labelNames: string[] = []): {
  impact: RiskLevel | null;
  severity: RiskLevel | null;
} {
  const normalized = new Set(
    labelNames.map((l) => String(l).trim().toLowerCase()),
  );
  const pickHighest = (prefix: "impact" | "severity"): RiskLevel | null => {
    if (normalized.has(`${prefix}:high`)) return "High";
    if (normalized.has(`${prefix}:medium`)) return "Medium";
    if (normalized.has(`${prefix}:low`)) return "Low";
    return null;
  };
  return {
    impact: pickHighest("impact"),
    severity: pickHighest("severity"),
  };
}

export function extractLinkedIssueNumber(
  text: string | null | undefined,
): number | null {
  const match = String(text ?? "").match(
    /\b(?:Closes|Fixes|Resolves|Refs|Issue)\s+#(\d+)\b/i,
  );
  return match ? Number(match[1]) : null;
}

/**
 * Determines the initial Kanban status of a newly investigated Issue.
 * Backlog Issues are never escalated to Wait (Backlog is already the human review lane); when
 * `needs_human_decision` is set, the caller flags it via banner / comment / `human-decision-required`
 * label instead, and Gate 1 escalates to Wait only once the Issue is moved to Ready.
 * Note: AI NEVER moves Backlog -> Ready automatically.
 */
export function evaluateSpecInitialStatus(
  _specResult: SpecWriterOutput,
): "backlog" | "wait" {
  return "backlog";
}

/**
 * Removes all HTML comments (`<!-- ... -->`) from text (unterminated comments are stripped to the end).
 */
export function stripHtmlComments(text: string | null | undefined): string {
  return String(text ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!--[\s\S]*$/, "");
}

/**
 * Returns `true` when an Issue body is `null`/empty, whitespace-only, or contains only HTML comments.
 */
export function isIssueBodyEmptyOrCommentsOnly(
  body: string | null | undefined,
): boolean {
  return stripHtmlComments(body).trim() === "";
}

/**
 * Determines whether `write-spec` should keep a blank (title-only) Issue body untouched and
 * post a caution comment instead when escalating to `Wait`.
 */
export function shouldDeferBlankIssueSpecOnWait({
  targetStatusKey,
  issueBody,
}: {
  targetStatusKey: "backlog" | "wait";
  issueBody: string | null | undefined;
}): boolean {
  return (
    targetStatusKey === "wait" && isIssueBodyEmptyOrCommentsOnly(issueBody)
  );
}

/**
 * Determines whether `write-spec` should keep a blank (title-only) Issue body untouched and
 * post a caution comment instead, when the spec writer reports that a human decision is needed.
 */
export function shouldDeferBlankIssueSpec({
  needsHumanDecision,
  issueBody,
}: {
  needsHumanDecision: boolean | null | undefined;
  issueBody: string | null | undefined;
}): boolean {
  return (
    needsHumanDecision === true && isIssueBodyEmptyOrCommentsOnly(issueBody)
  );
}

/**
 * Builds the automated caution comment (starting with `⚠️ **`) posted when a blank Issue needs a
 * human decision. The Issue stays in `Backlog` (it is NOT moved to `Wait`).
 */
export function buildBlankIssueWaitComment({
  decisionReason,
  aiLabel,
  impact,
  severity,
}: {
  decisionReason?: string | null;
  aiLabel: string;
  impact: RiskLevel;
  severity: RiskLevel;
}): string {
  const reason =
    String(decisionReason ?? "").trim() ||
    "Issue 本文が未記載のため、仕様確定にあたり設計判断・要件の確認が必要です。";
  return [
    `⚠️ **人間の判断が必要です（Status: \`Backlog\`）**: タイトルのみの Issue のため本文は変更せず、Status は **\`Backlog\`** のまま \`${LABEL_HUMAN_DECISION_REQUIRED}\` ラベルを付与しました。`,
    "",
    `**確認事項**: ${reason}`,
    "",
    `- 初期 Impact: **${impact}** / 初期 Severity: **${severity}**`,
    `- 次のアクション: Issue 本文に要件を追記するか、このコメントへの回答を Issue コメントで記載してください。判断が済んだら \`${LABEL_HUMAN_DECISION_REQUIRED}\` ラベルを外し、AI に実装させる場合は \`${aiLabel}\` と \`status:ready\` ラベルを付与してください（ラベルが残ったまま Ready にすると \`Wait\` へ移動します）。`,
  ].join("\n");
}

/**
 * Gate 1 (Ready -> InProgress | Wait | Skip):
 * - First checks that the Issue carries the `AI` tag (`aiLabel`). Without `AI`, AI does NOT touch or escalate the Issue (human-owned task).
 * - If the `human-decision-required` label still remains, escalates to Wait (even when Gate 1 is disabled).
 * - When `gate1.enabled === false`, skips risk-matrix gating and proceeds directly to InProgress.
 * - Otherwise checks the configured 3x3 Impact x Severity `riskMatrix` (respecting `gate1.requireRiskLabels`).
 */
export function evaluateImplementationEligibility(
  labelNames: string[] = [],
  aiLabel: string = DEFAULT_AI_LABEL,
  options: {
    riskMatrix?: PartialRiskMatrixConfig | RiskMatrixConfig;
    gate1?: Partial<Gate1GuardrailConfig>;
  } = {},
): EligibilityDecision {
  if (!hasAiLabel(labelNames, aiLabel)) {
    return {
      eligible: false,
      skipWithoutEscalation: true,
      nextStatusOnReject: null,
      reason: `Issue does not carry required "${aiLabel}" label; skipping AI implementation.`,
    };
  }

  if (hasHumanDecisionRequiredLabel(labelNames)) {
    return {
      eligible: false,
      skipWithoutEscalation: false,
      nextStatusOnReject: "wait",
      reason: `Issue still carries "${LABEL_HUMAN_DECISION_REQUIRED}" label (unresolved human decision). Escalating to Wait.`,
    };
  }

  if (options.gate1?.enabled === false) {
    return {
      eligible: true,
      skipWithoutEscalation: false,
      nextStatusOnReject: null,
      reason: `Label "${aiLabel}" confirmed and Gate 1 risk check is disabled by config.`,
    };
  }

  const { impact, severity } = extractRiskLevelsFromLabels(labelNames);
  if ((!impact || !severity) && options.gate1?.requireRiskLabels === false) {
    return {
      eligible: true,
      skipWithoutEscalation: false,
      nextStatusOnReject: null,
      reason: `Label "${aiLabel}" confirmed and missing risk labels are allowed (gate1.requireRiskLabels=false).`,
    };
  }

  const eligible = isAiAllowedRiskMatrix(impact, severity, options.riskMatrix);
  const allowedText = formatAllowedRiskCells(options.riskMatrix);

  return {
    eligible,
    skipWithoutEscalation: false,
    nextStatusOnReject: eligible ? null : "wait",
    reason: eligible
      ? `Label "${aiLabel}" and AI-eligible risk (${impact} x ${severity}) confirmed.`
      : `Risk (${impact ?? "unset"} x ${severity ?? "unset"}) requires human handling (AI allowed for: ${allowedText}). Escalating to Wait.`,
  };
}

/**
 * Gate 2 (InReview -> InReview | Wait):
 * Combines mechanical diff guardrails and AI semantic re-evaluation against the configured 3x3 risk matrix.
 * Supports product-level toggles via `gate2` (`enabled`, `checkRiskMatrix`, `checkSpecAlignment`).
 */
export function evaluateReviewGateVerdict({
  guardrailResult,
  aiJudgeResult,
  riskMatrix = DEFAULT_RISK_MATRIX,
  gate2,
}: {
  guardrailResult: Pick<GuardrailEvaluationResult, "passed">;
  aiJudgeResult: AiJudgeOutput;
  riskMatrix?: PartialRiskMatrixConfig | RiskMatrixConfig;
  gate2?: Partial<Gate2GuardrailConfig>;
}): ReviewGateVerdict {
  const impact = normalizeRiskLevel(aiJudgeResult?.impact, "Medium");
  const severity = normalizeRiskLevel(aiJudgeResult?.severity, "Medium");
  const specAligned = aiJudgeResult?.spec_aligned === true;
  const hardPassed = guardrailResult?.passed === true;

  const gate2Enabled = gate2?.enabled !== false;
  const riskPassed =
    gate2?.checkRiskMatrix === false
      ? true
      : isAiAllowedRiskMatrix(impact, severity, riskMatrix);
  const specPassed = gate2?.checkSpecAlignment === false ? true : specAligned;

  const eligible = gate2Enabled ? hardPassed && riskPassed && specPassed : true;

  const verdictHeader = eligible
    ? `✅ **AI Review Gate: Auto-Release Eligible (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`
    : `🛑 **AI Review Gate: Escalated to Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`;

  const nextStepGuide = eligible
    ? "人間のレビュアーがこのPRを **Approve** すると、自動的に `Release` レーンへ移動し、マージ＆リリース検証が実行されます。"
    : "リスク基準超過または仕様確認事項が検出されたため、カンバンを **`Wait`** に移動しました。人間が内容を確認・判断し、手動対応または修正を行ってください。";

  return {
    eligible,
    nextIssueStatusKey: eligible ? "inreview" : "wait",
    impact,
    severity,
    specAligned,
    hardPassed,
    verdictHeader,
    nextStepGuide,
  };
}

/**
 * Gate 3 (Approve: InReview -> Release | Wait | Skip):
 * Determines whether a human-approved PR should auto-merge and move to Release.
 * Non-AI PRs/Issues (without `aiLabel`) are skipped cleanly without escalation.
 */
export function evaluateReleasePromotion({
  prState,
  labelNames = [],
  linkedIssueLabels = [],
  aiLabel = DEFAULT_AI_LABEL,
}: {
  prState: string;
  labelNames?: string[];
  linkedIssueLabels?: string[];
  aiLabel?: string;
}): ReleasePromotionDecision {
  if (String(prState).toLowerCase() !== PR_STATE_OPEN) {
    return {
      shouldPromote: false,
      escalateToWait: false,
      reason: `PR state is "${prState}" (must be OPEN).`,
    };
  }

  const isAiOwned =
    hasAiLabel(labelNames, aiLabel) || hasAiLabel(linkedIssueLabels, aiLabel);
  if (!isAiOwned) {
    return {
      shouldPromote: false,
      escalateToWait: false,
      reason: `Neither PR nor linked Issue carries "${aiLabel}" label; skipping AI auto-release.`,
    };
  }

  const normalized = new Set(labelNames.map((l) => String(l).toLowerCase()));
  if (normalized.has(LABEL_AUTO_RELEASE_BLOCKED)) {
    return {
      shouldPromote: false,
      escalateToWait: true,
      reason: `PR carries ${LABEL_AUTO_RELEASE_BLOCKED}; escalating Issue to Wait for human release decision.`,
    };
  }

  if (!normalized.has(LABEL_AUTO_RELEASE_ELIGIBLE)) {
    return {
      shouldPromote: false,
      escalateToWait: true,
      reason: `PR does not carry ${LABEL_AUTO_RELEASE_ELIGIBLE}; escalating Issue to Wait.`,
    };
  }

  return {
    shouldPromote: true,
    escalateToWait: false,
    reason: `PR is OPEN, approved, and marked ${LABEL_AUTO_RELEASE_ELIGIBLE}.`,
  };
}

/**
 * Loop Quota Policy: Prevents backlog flooding when discovering next improvement issues.
 */
export function evaluateDiscoveryQuota({
  loopConfig = {},
  openAiBacklogCount = 0,
}: {
  loopConfig?: Partial<LoopConfig>;
  openAiBacklogCount?: number;
}): DiscoveryQuotaDecision {
  if (loopConfig.enabled === false) {
    return {
      shouldDiscover: false,
      reason: "Autonomous loop discovery is disabled in ai-loop.config.json.",
    };
  }
  const maxAllowed = Number(
    loopConfig.maxOpenAiBacklogIssues ?? DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  );
  if (openAiBacklogCount >= maxAllowed) {
    return {
      shouldDiscover: false,
      reason: `Open AI-discovered backlog issues (${openAiBacklogCount}) reached limit (${maxAllowed}).`,
    };
  }
  return {
    shouldDiscover: true,
    reason: `Open AI backlog count (${openAiBacklogCount}/${maxAllowed}) is below threshold.`,
  };
}

const VALID_STATUS_KEYS = new Set<string>([
  "project",
  "backlog",
  "ready",
  "inprogress",
  "inreview",
  "release",
  "done",
  "wait",
]);

const VALID_RISK_SUFFIXES = new Set<string>(["low", "medium", "high"]);

/**
 * Picks the single most recently attached label (`後に付けた方`) among currently attached
 * labels matching `prefix` (`status:` | `impact:` | `severity:`).
 * Uses chronological GitHub Issue `labeled` event IDs when available, falling back to
 * `triggerLabel` (if currently attached) or the rightmost label in `currentLabels`.
 */
export function pickLatestPrefixedValue(
  currentLabels: string[],
  prefix: "status:" | "impact:" | "severity:",
  validSuffixes: ReadonlySet<string>,
  issueEvents: GitHubIssueEvent[] = [],
  triggerLabel: string = "",
): string {
  const matchingSuffixes: string[] = [];
  for (const raw of currentLabels) {
    const lower = String(raw).trim().toLowerCase();
    if (lower.startsWith(prefix)) {
      const suffix = lower.slice(prefix.length);
      if (validSuffixes.has(suffix) && !matchingSuffixes.includes(suffix)) {
        matchingSuffixes.push(suffix);
      }
    }
  }

  if (matchingSuffixes.length === 0) return "";
  if (matchingSuffixes.length === 1) return matchingSuffixes[0];

  const candidateSet = new Set(matchingSuffixes);
  let latestSuffix = "";
  let highestEventId = -1;

  for (const ev of issueEvents) {
    if (ev.event !== ISSUE_EVENT_LABELED || !ev.label?.name) continue;
    const evLower = ev.label.name.trim().toLowerCase();
    if (!evLower.startsWith(prefix)) continue;
    const suffix = evLower.slice(prefix.length);
    if (candidateSet.has(suffix) && ev.id >= highestEventId) {
      highestEventId = ev.id;
      latestSuffix = suffix;
    }
  }

  if (latestSuffix) return latestSuffix;

  const triggerLower = triggerLabel.trim().toLowerCase();
  if (triggerLower.startsWith(prefix)) {
    const triggerSuffix = triggerLower.slice(prefix.length);
    if (candidateSet.has(triggerSuffix)) {
      return triggerSuffix;
    }
  }

  return matchingSuffixes[matchingSuffixes.length - 1];
}

/**
 * Determines whether an Issue represents a `Project` (parent umbrella issue) whose
 * definition of completion is `Done`, rather than a child sub-issue or standalone task
 * whose definition of completion is `Release`.
 */
export function isProjectIssue({
  currentLabels = [],
  issueEvents = [],
  hasParent = false,
  subIssueCount = 0,
}: {
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  hasParent?: boolean;
  subIssueCount?: number;
}): boolean {
  if (hasParent) {
    return false;
  }
  const latestStatus = pickLatestPrefixedValue(
    currentLabels,
    LABEL_PREFIX_STATUS,
    VALID_STATUS_KEYS,
    issueEvents,
  );
  if (latestStatus === "project" || latestStatus === "done") {
    return true;
  }
  if (subIssueCount > 0) {
    return true;
  }
  return false;
}

/**
 * Resolves the terminal Kanban status key when an Issue completes / closes:
 * - Child sub-issues and parentless non-Project issues complete at `release` (`Release`).
 * - `Project` parent issues complete at `done` (`Done`).
 */
export function resolveTerminalStatusKey(params: {
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  hasParent?: boolean;
  subIssueCount?: number;
}): "release" | "done" {
  return isProjectIssue(params) ? "done" : "release";
}

/**
 * Evaluates whether a `Project` parent Issue should automatically transition to `Done`
 * because it has >= 1 sub-issues and EVERY sub-issue has reached `Release` (`status:release`).
 */
export function evaluateParentProjectCompletion({
  parentState,
  parentLabels = [],
  parentEvents = [],
  parentBoardStatusOptionName = "",
  statuses,
  subIssues = [],
}: {
  parentState: string;
  parentLabels?: string[];
  parentEvents?: GitHubIssueEvent[];
  parentBoardStatusOptionName?: string;
  statuses?: BoardStatusesConfig;
  subIssues: RelatedIssueSummary[];
}): ParentProjectCompletionDecision {
  if (subIssues.length === 0) {
    return {
      shouldComplete: false,
      reason: "Parent issue has no sub-issues.",
    };
  }

  const parentLatestStatus = pickLatestPrefixedValue(
    parentLabels,
    LABEL_PREFIX_STATUS,
    VALID_STATUS_KEYS,
    parentEvents,
  );
  const effectiveParentStatus =
    parentLatestStatus ||
    (statuses
      ? resolveStatusKeyFromBoardOption(parentBoardStatusOptionName, statuses)
      : "");

  if (effectiveParentStatus === "done") {
    return {
      shouldComplete: false,
      reason: "Parent Project issue is already in status:done.",
    };
  }

  if (effectiveParentStatus !== "project") {
    return {
      shouldComplete: false,
      reason: `Parent issue status is "${effectiveParentStatus || "unset"}" (must be "project").`,
    };
  }

  const unreleasedChildren = subIssues.filter((child) => {
    const childStatus = pickLatestPrefixedValue(
      child.labels,
      LABEL_PREFIX_STATUS,
      VALID_STATUS_KEYS,
    );
    return childStatus !== "release";
  });

  if (unreleasedChildren.length > 0) {
    const pendingNums = unreleasedChildren
      .map((c) => `#${c.number}`)
      .join(", ");
    return {
      shouldComplete: false,
      reason: `Parent Project still has ${unreleasedChildren.length}/${subIssues.length} sub-issue(s) not yet in Release (${pendingNums}).`,
    };
  }

  return {
    shouldComplete: true,
    reason: `All ${subIssues.length} sub-issue(s) of Project reached Release (parent state="${parentState}"); moving parent Project to Done.`,
  };
}

/**
 * Builds the Project integration branch name by expanding `pattern`
 * (default: `ai/project-{{ISSUE_NUMBER}}` → `ai/project-<parentIssueNumber>`).
 * An invalid `pattern` falls back to the default pattern.
 * Throws for non-positive, non-integer, or NaN issue numbers to avoid invalid branch names.
 */
export function buildProjectBaseBranchName(
  parentIssueNumber: number,
  pattern: string = DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
): string {
  if (!Number.isInteger(parentIssueNumber) || parentIssueNumber <= 0) {
    throw new Error(
      `Invalid parent issue number for Project branch: ${String(parentIssueNumber)}`,
    );
  }
  const normalized = normalizeBranchNamePattern(
    pattern,
    DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  );
  return expandBranchNamePattern(normalized, parentIssueNumber);
}

/**
 * Builds the working branch name for an Issue implementation.
 * Uses `branches.childIssue` when the Issue has a parent Project, otherwise `branches.issue`
 * (default for both: `ai/issue-{{ISSUE_NUMBER}}`). A missing or invalid `childIssue`
 * pattern falls back to the (normalized) `issue` pattern, and a missing or invalid `issue`
 * pattern falls back to the default pattern.
 * Throws for non-positive, non-integer, or NaN issue numbers.
 */
export function buildIssueBranchName({
  issueNumber,
  hasParentProject,
  branches,
}: {
  issueNumber: number;
  hasParentProject: boolean;
  branches?: PartialBranchNamingConfig;
}): string {
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
    throw new Error(
      `Invalid issue number for Issue branch: ${String(issueNumber)}`,
    );
  }
  const issuePattern = normalizeBranchNamePattern(
    branches?.issue,
    DEFAULT_ISSUE_BRANCH_PATTERN,
  );
  const pattern = hasParentProject
    ? normalizeBranchNamePattern(branches?.childIssue, issuePattern)
    : issuePattern;
  return expandBranchNamePattern(pattern, issueNumber);
}

/**
 * Resolves the base branch a child Issue implementation should target.
 * Returns the Project integration branch only when the Issue has a parent whose latest
 * `status:*` label is `project` AND the integration branch already exists; otherwise
 * falls back to `defaultBranch`.
 *
 * Notes for callers:
 * - `parentEvents` is optional. When omitted (e.g. `getIssueHierarchy()` only returns
 *   `parent.labels`), the latest `status:*` label is resolved from `parentLabels` alone,
 *   so if multiple `status:*` labels remain the last one in the array wins.
 * - Unlike `evaluateParentProjectCompletion`, this function intentionally does not fall
 *   back to the board Status option (`statuses` / `parentBoardStatusOptionName`) or to
 *   `parentState` (e.g. a manually closed parent); callers must pass accurate labels.
 * - A missing, non-integer, or non-positive `parentIssueNumber` is treated as "no parent"
 *   and falls back to `defaultBranch` without throwing.
 */
export function resolveImplementationBaseBranch({
  defaultBranch,
  parentIssueNumber,
  parentLabels = [],
  parentEvents = [],
  projectBranchExists = false,
  projectBranchPattern = DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
}: {
  defaultBranch: string;
  parentIssueNumber?: number | null;
  parentLabels?: string[];
  parentEvents?: GitHubIssueEvent[];
  projectBranchExists?: boolean;
  /** Project integration branch name pattern (`branches.projectBase`). Invalid values fall back to the default. */
  projectBranchPattern?: string;
}): ImplementationBaseBranchDecision {
  if (
    parentIssueNumber === null ||
    parentIssueNumber === undefined ||
    !Number.isInteger(parentIssueNumber) ||
    parentIssueNumber <= 0
  ) {
    return {
      baseBranch: defaultBranch,
      isProjectBranch: false,
      reason: "Issue has no parent; using default branch.",
    };
  }

  const parentStatus = pickLatestPrefixedValue(
    parentLabels,
    LABEL_PREFIX_STATUS,
    VALID_STATUS_KEYS,
    parentEvents,
  );
  if (parentStatus !== "project") {
    return {
      baseBranch: defaultBranch,
      isProjectBranch: false,
      reason: `Parent #${parentIssueNumber} status is "${parentStatus || "unset"}" (not "project"); using default branch.`,
    };
  }

  const projectBranch = buildProjectBaseBranchName(
    parentIssueNumber,
    projectBranchPattern,
  );
  if (!projectBranchExists) {
    return {
      baseBranch: defaultBranch,
      isProjectBranch: false,
      reason: `Project integration branch "${projectBranch}" does not exist; using default branch.`,
    };
  }

  return {
    baseBranch: projectBranch,
    isProjectBranch: true,
    reason: `Parent #${parentIssueNumber} is a Project with integration branch "${projectBranch}".`,
  };
}

/**
 * GitHub only auto-closes linked Issues (`Closes #N`) when a PR merges into the default
 * branch. Returns true when the PR base is non-empty and differs from the default branch,
 * meaning the linked Issue must be closed explicitly after merge.
 * Returns false when either branch name is empty (e.g. the default branch could not be
 * resolved), so an unknown default branch never triggers an explicit close.
 */
export function shouldExplicitlyCloseLinkedIssueAfterMerge({
  baseBranch,
  defaultBranch,
}: {
  baseBranch: string;
  defaultBranch: string;
}): boolean {
  const base = String(baseBranch ?? "").trim();
  if (!base) return false;
  const def = String(defaultBranch ?? "").trim();
  if (!def) return false;
  return base !== def;
}

/**
 * Decides what to do once every child of a Project has been released:
 * - no integration branch -> skip; the parent Project stays open until it is closed
 *   manually or an integration PR is merged (never auto-completed here)
 * - integration branch without an integration PR -> open one
 * - integration PR already open -> nothing new to do
 */
export function evaluateProjectIntegrationAction({
  projectBranchExists,
  existingIntegrationPrNumber,
}: {
  projectBranchExists: boolean;
  existingIntegrationPrNumber?: number | null;
}): ProjectIntegrationActionDecision {
  if (!projectBranchExists) {
    return {
      action: "skip_no_integration_branch",
      reason:
        "No Project integration branch exists; parent Project stays open until it is closed manually or an integration PR is merged.",
    };
  }
  if (
    typeof existingIntegrationPrNumber === "number" &&
    Number.isInteger(existingIntegrationPrNumber) &&
    existingIntegrationPrNumber > 0
  ) {
    return {
      action: "already_open",
      reason: `Integration PR #${existingIntegrationPrNumber} is already open.`,
    };
  }
  return {
    action: "open_integration_pr",
    reason: "Project integration branch exists without an open integration PR.",
  };
}

/**
 * Evaluates whether a `Project` Issue carrying the `AI` label should be decomposed
 * into child sub-issues, preventing duplicate or nested decomposition.
 */
export function evaluateProjectDecompositionEligibility({
  issueState,
  issueBody = "",
  currentLabels = [],
  issueEvents = [],
  aiLabel = DEFAULT_AI_LABEL,
  hasParent = false,
  existingSubIssueCount = 0,
}: {
  issueState: string;
  issueBody?: string | null;
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  aiLabel?: string;
  hasParent?: boolean;
  existingSubIssueCount?: number;
}): ProjectDecompositionEligibility {
  if (String(issueState ?? "").toLowerCase() !== PR_STATE_OPEN) {
    return {
      eligible: false,
      skipWithoutEscalation: true,
      reason: `Issue state is "${issueState}" (must be open).`,
    };
  }

  if (!hasAiLabel(currentLabels, aiLabel)) {
    return {
      eligible: false,
      skipWithoutEscalation: true,
      reason: `Issue does not carry "${aiLabel}" label; skipping AI project decomposition.`,
    };
  }

  const latestStatus = pickLatestPrefixedValue(
    currentLabels,
    LABEL_PREFIX_STATUS,
    VALID_STATUS_KEYS,
    issueEvents,
  );
  if (latestStatus !== "project") {
    return {
      eligible: false,
      skipWithoutEscalation: true,
      reason: `Issue status is "${latestStatus || "unset"}" (must be "project").`,
    };
  }

  if (hasParent) {
    return {
      eligible: false,
      skipWithoutEscalation: true,
      reason: "Issue is already a child sub-issue; skipping nested decomposition.",
    };
  }

  if (existingSubIssueCount > 0 || hasProjectDecomposedMarker(issueBody)) {
    return {
      eligible: false,
      skipWithoutEscalation: true,
      reason: `Project already has sub-issues (${existingSubIssueCount}) or decomposition marker; skipping duplicate decomposition.`,
    };
  }

  return {
    eligible: true,
    skipWithoutEscalation: false,
    reason: `Issue is open in Project with "${aiLabel}" label and has not been decomposed yet.`,
  };
}

/**
 * Evaluates whether `spec-writer` should generate a single-task specification for an Issue:
 * - Project parent issues skip single-task spec generation and sync to `Project`.
 * - Child sub-issues (`hasParent === true`) skip `spec-writer` so `project-decomposer` can first
 *   create title-only empty child issues, link them, and then populate their specs without races.
 * - Issues already containing `SPEC_GENERATED_MARKER` skip duplicate spec generation.
 */
export function evaluateSpecWriterEligibility({
  issueBody = "",
  currentLabels = [],
  issueEvents = [],
  hasParent = false,
  subIssueCount = 0,
}: {
  issueBody?: string | null;
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  hasParent?: boolean;
  subIssueCount?: number;
}): SpecWriterEligibility {
  if (
    isProjectIssue({
      currentLabels,
      issueEvents,
      hasParent,
      subIssueCount,
    })
  ) {
    return {
      eligible: false,
      syncProjectBoard: true,
      syncBacklogIfUnlabeled: false,
      reason:
        "Issue is a Project parent issue; skipping single-task AI spec generation.",
    };
  }

  if (hasParent) {
    return {
      eligible: false,
      syncProjectBoard: false,
      syncBacklogIfUnlabeled: false,
      reason:
        "Issue is a child sub-issue managed by project-decomposer; skipping duplicate AI spec generation.",
    };
  }

  if (hasSpecMarker(issueBody)) {
    const hasStatusLabel = currentLabels.some((l) =>
      l.toLowerCase().startsWith(LABEL_PREFIX_STATUS),
    );
    return {
      eligible: false,
      syncProjectBoard: false,
      syncBacklogIfUnlabeled: !hasStatusLabel,
      reason: "Spec marker already present; skipping AI spec generation.",
    };
  }

  return {
    eligible: true,
    syncProjectBoard: false,
    syncBacklogIfUnlabeled: false,
    reason: "Issue is eligible for single-task AI spec generation.",
  };
}

/**
 * Evaluates whether spec generation should run for an Issue on `opened` or `labeled` events:
 * - `labeled`: only open, `AI`-labeled, non-Project, unmarked Issues whose effective status is
 *   `backlog` and whose body is empty / HTML comments only (never overwrites human-written bodies).
 * - `opened` (or empty / unknown actions): legacy behavior; eligible unless Project parent or already marked.
 * The effective status prefers the latest `status:*` label, falling back to the board Status option.
 */
export function evaluateSpecWriteEligibility({
  eventAction,
  issueState,
  issueBody = "",
  currentLabels = [],
  issueEvents = [],
  aiLabel = DEFAULT_AI_LABEL,
  hasParent = false,
  subIssueCount = 0,
  boardStatusOptionName = "",
  boardStatuses,
}: {
  eventAction: string;
  issueState: string;
  issueBody?: string | null;
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  aiLabel?: string;
  hasParent?: boolean;
  subIssueCount?: number;
  boardStatusOptionName?: string | null;
  boardStatuses?: BoardStatusesConfig;
}): SpecWriteEligibility {
  const labelStatus = pickLatestPrefixedValue(
    currentLabels,
    LABEL_PREFIX_STATUS,
    VALID_STATUS_KEYS,
    issueEvents,
  ) as KanbanStatusKey | "";
  const effectiveStatusKey: KanbanStatusKey | "" =
    labelStatus ||
    (boardStatuses
      ? resolveStatusKeyFromBoardOption(boardStatusOptionName, boardStatuses)
      : "");
  const result = (eligible: boolean, reason: string): SpecWriteEligibility => ({
    eligible,
    effectiveStatusKey,
    reason,
  });
  const projectIssue = isProjectIssue({
    currentLabels,
    issueEvents,
    hasParent,
    subIssueCount,
  });

  if (String(eventAction ?? "").trim().toLowerCase() === ISSUE_EVENT_LABELED) {
    if (String(issueState ?? "").trim().toLowerCase() !== PR_STATE_OPEN) {
      return result(false, "Issue is not open; skipping AI spec generation.");
    }
    if (!hasAiLabel(currentLabels, aiLabel)) {
      return result(false, "Issue does not have the AI label; skipping AI spec generation.");
    }
    if (projectIssue) {
      return result(false, "Issue is a Project parent issue; skipping single-task AI spec generation.");
    }
    if (hasSpecMarker(issueBody)) {
      return result(false, "Spec marker already present; skipping AI spec generation.");
    }
    if (hasHumanDecisionRequiredLabel(currentLabels)) {
      return result(false, `Issue carries "${LABEL_HUMAN_DECISION_REQUIRED}" label (awaiting human decision); skipping AI spec generation.`);
    }
    if (effectiveStatusKey !== "backlog") {
      return result(false, "Issue is not in Backlog; skipping AI spec generation.");
    }
    if (!isIssueBodyEmptyOrCommentsOnly(issueBody)) {
      return result(false, "Issue body contains human-written content; skipping AI spec generation to avoid overwriting it.");
    }
    return result(true, "Backlog Issue with AI label and empty body is eligible for AI spec generation.");
  }

  if (projectIssue) {
    return result(false, "Issue is a Project parent issue; skipping single-task AI spec generation.");
  }
  if (hasSpecMarker(issueBody)) {
    return result(false, "Spec marker already present; skipping AI spec generation.");
  }
  return result(true, "Issue is eligible for AI spec generation.");
}

/**
 * Normalizes a decomposed child task item and verifies whether it fits within the
 * configured `riskMatrix` so only guardrail-compliant tasks receive the `AI` label.
 */
export function normalizeDecomposedChildTask(
  task: ProjectChildSpecItem,
  riskMatrix: PartialRiskMatrixConfig | RiskMatrixConfig = DEFAULT_RISK_MATRIX,
): {
  title: string;
  impact: RiskLevel;
  severity: RiskLevel;
  aiEligible: boolean;
  initialStatusKey: "backlog" | "wait";
} {
  const title = String(task.title ?? "").trim();
  const impact = normalizeRiskLevel(task.impact, "Low");
  const severity = normalizeRiskLevel(task.severity, "Low");
  const matrixAllowed = isAiAllowedRiskMatrix(impact, severity, riskMatrix);
  const aiEligible = task.ai_eligible !== false && matrixAllowed;
  return {
    title,
    impact,
    severity,
    aiEligible,
    // Backlog Issues are never escalated to Wait; human-owned tasks stay in Backlog without the AI label
    initialStatusKey: "backlog",
  };
}

/**
 * Resolves real-time Issue Label / Close event -> GitHub Projects v2 Kanban sync intent.
 * - Guarantees there is ALWAYS at most ONE `status:*` (and `impact:*` / `severity:*`) label,
 *   always switching to whichever label was attached later (`後に付けた方`).
 * - `closed` action -> moves child / parentless task issues to `release` (`Release`)
 *   and `Project` parent issues to `done` (`Done`).
 */
export function resolveKanbanSyncIntent({
  eventAction,
  triggerLabel = "",
  currentLabels = [],
  issueEvents = [],
  hasParent = false,
  subIssueCount = 0,
}: {
  eventAction: string;
  triggerLabel?: string;
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  aiLabel?: string;
  hasParent?: boolean;
  subIssueCount?: number;
}): KanbanSyncIntent {
  const action = String(eventAction ?? "").trim().toLowerCase();

  const latestImpactRaw = pickLatestPrefixedValue(
    currentLabels,
    LABEL_PREFIX_IMPACT,
    VALID_RISK_SUFFIXES,
    issueEvents,
    triggerLabel,
  );
  const latestSeverityRaw = pickLatestPrefixedValue(
    currentLabels,
    LABEL_PREFIX_SEVERITY,
    VALID_RISK_SUFFIXES,
    issueEvents,
    triggerLabel,
  );
  const impact: RiskLevel | "" = latestImpactRaw
    ? normalizeRiskLevel(latestImpactRaw)
    : "";
  const severity: RiskLevel | "" = latestSeverityRaw
    ? normalizeRiskLevel(latestSeverityRaw)
    : "";

  if (action === ISSUE_EVENT_CLOSED) {
    const terminalStatus = resolveTerminalStatusKey({
      currentLabels,
      issueEvents,
      hasParent,
      subIssueCount,
    });
    return {
      shouldSync: true,
      statusKey: terminalStatus,
      impact,
      severity,
      reason:
        terminalStatus === "done"
          ? "Project issue closed; switching to status:done and Kanban Done."
          : "Task issue closed; switching to status:release and Kanban Release.",
    };
  }

  if (action !== ISSUE_EVENT_LABELED) {
    return {
      shouldSync: false,
      statusKey: "",
      impact: "",
      severity: "",
      reason: `Unsupported event action "${eventAction}".`,
    };
  }

  const latestStatusRaw = pickLatestPrefixedValue(
    currentLabels,
    LABEL_PREFIX_STATUS,
    VALID_STATUS_KEYS,
    issueEvents,
    triggerLabel,
  );
  const statusKey = (latestStatusRaw as KanbanStatusKey) || "";

  const statusLabelCount = currentLabels.filter((l) =>
    String(l).trim().toLowerCase().startsWith(LABEL_PREFIX_STATUS),
  ).length;

  const trigger = String(triggerLabel ?? "").trim().toLowerCase();
  const isTrackedTrigger =
    trigger.startsWith(LABEL_PREFIX_STATUS) ||
    trigger.startsWith(LABEL_PREFIX_IMPACT) ||
    trigger.startsWith(LABEL_PREFIX_SEVERITY);

  // Even if triggered by a non-tracked label, clean up if duplicate status:* labels exist
  if (!isTrackedTrigger && statusLabelCount <= 1) {
    return {
      shouldSync: false,
      statusKey: "",
      impact: "",
      severity: "",
      reason: `Label "${triggerLabel}" is not a synced Kanban field label.`,
    };
  }

  if (!statusKey && !impact && !severity) {
    return {
      shouldSync: false,
      statusKey: "",
      impact: "",
      severity: "",
      reason: `No valid status/impact/severity labels present on the Issue.`,
    };
  }

  return {
    shouldSync: true,
    statusKey,
    impact,
    severity,
    reason: `Syncing latest labels (status=${statusKey || "none"}, impact=${impact || "none"}, severity=${severity || "none"}) to Kanban.`,
  };
}

export function isBotLogin(login?: string | null, userType?: string | null): boolean {
  if (String(userType ?? "").toLowerCase() === GITHUB_BOT_USER_TYPE) return true;
  const clean = String(login ?? "").trim().toLowerCase();
  return clean.endsWith(BOT_LOGIN_SUFFIX);
}

/**
 * Formats human `CHANGES_REQUESTED` review summary and inline file/line comments
 * into structured Markdown for the PR revision prompt.
 */
export function formatPullRequestReviewFeedback({
  reviews = [],
  inlineComments = [],
  targetReviewId,
}: {
  reviews?: GitHubPullRequestReview[];
  inlineComments?: GitHubPullRequestReviewComment[];
  targetReviewId?: number | null;
}): string {
  const humanChangesRequested = reviews.filter(
    (r) =>
      String(r.state ?? "").toUpperCase() === REVIEW_STATE_CHANGES_REQUESTED &&
      !isBotLogin(r.user?.login, r.user?.type),
  );

  const targetReview =
    (targetReviewId
      ? humanChangesRequested.find((r) => r.id === targetReviewId)
      : undefined) ?? humanChangesRequested.at(-1);

  const sections: string[] = [];

  if (targetReview) {
    const reviewer = targetReview.user?.login || "reviewer";
    const summaryBody = String(targetReview.body ?? "").trim();
    if (summaryBody) {
      sections.push(`### レビュー全体コメント (@${reviewer})\n${summaryBody}`);
    }
  }

  const targetId = targetReview?.id ?? targetReviewId ?? null;
  const fallbackInline = selectRevisionReplyTargetComments(
    inlineComments,
    targetId,
  );

  if (fallbackInline.length > 0) {
    const formattedInline = fallbackInline.map((c, idx) => {
      const lineInfo = c.line ?? c.original_line;
      const loc = lineInfo ? `${c.path}:${lineInfo}` : c.path;
      const hunkBlock = c.diff_hunk
        ? `\n\`\`\`diff\n${c.diff_hunk.slice(-MAX_INLINE_DIFF_HUNK_CHARS)}\n\`\`\``
        : "";
      return `#### 指摘 ${idx + 1}: \`${loc}\` (@${c.user?.login || "reviewer"})${hunkBlock}\n${c.body.trim()}`;
    });
    sections.push(
      `### ファイル・行単位のインライン指摘\n\n${formattedInline.join("\n\n")}`,
    );
  }

  return sections.join("\n\n").trim();
}

/**
 * Selects the human inline review comments that belong to the target review
 * (falling back to all human comments when none match). Bot and empty comments
 * are always excluded. Shared by the revision prompt and the reply targets.
 */
export function selectRevisionReplyTargetComments(
  inlineComments: GitHubPullRequestReviewComment[] = [],
  targetReviewId?: number | null,
): GitHubPullRequestReviewComment[] {
  const human = inlineComments.filter(
    (c) =>
      !isBotLogin(c.user?.login, c.user?.type) &&
      Boolean(String(c.body ?? "").trim()),
  );
  if (!targetReviewId) return human;
  const relevant = human.filter(
    (c) => c.pull_request_review_id === targetReviewId,
  );
  return relevant.length > 0 ? relevant : human;
}

/**
 * Drops model-generated replies whose `comment_id` is not an allowed integer ID,
 * whose reply text is blank, or which duplicate an earlier `comment_id`.
 */
export function sanitizeRevisionReplies(
  replies: unknown,
  allowedIds: Iterable<number>,
): RevisionReplyItem[] {
  if (!Array.isArray(replies)) return [];
  const allowed = new Set(allowedIds);
  const seen = new Set<number>();
  const result: RevisionReplyItem[] = [];
  for (const item of replies) {
    if (!item || typeof item !== "object") continue;
    const { comment_id: commentId, reply } = item as Partial<RevisionReplyItem>;
    if (!Number.isInteger(commentId)) continue;
    const id = commentId as number;
    if (!allowed.has(id) || seen.has(id)) continue;
    const text = typeof reply === "string" ? reply.trim() : "";
    if (!text) continue;
    seen.add(id);
    result.push({ comment_id: id, reply: text });
  }
  return result;
}

const REVIEW_STATE_APPROVED = "APPROVED";

/**
 * Returns the latest human `CHANGES_REQUESTED` review that has not yet been answered
 * by a revision summary comment (`REVISION_SUMMARY_COMMENT_MARKER`) posted after it.
 * Returns `null` when there is no such review, it was already addressed, or a human
 * `APPROVED` review was submitted after it.
 */
export function selectPendingRevisionReview({
  reviews = [],
  prComments = [],
}: {
  reviews?: GitHubPullRequestReview[];
  prComments?: GitHubComment[];
}): GitHubPullRequestReview | null {
  const toTime = (value?: string) => Date.parse(String(value ?? "")) || 0;
  let latest: GitHubPullRequestReview | null = null;
  for (const r of reviews) {
    if (String(r.state ?? "").toUpperCase() !== REVIEW_STATE_CHANGES_REQUESTED) continue;
    if (isBotLogin(r.user?.login, r.user?.type)) continue;
    if (!latest || toTime(r.submitted_at) >= toTime(latest.submitted_at)) latest = r;
  }
  if (!latest) return null;
  const reviewTime = toTime(latest.submitted_at);
  // `>=`: GitHub timestamps are second-granular, so a same-second summary still counts.
  const answered = prComments.some(
    (c) => String(c.body ?? "").includes(REVISION_SUMMARY_COMMENT_MARKER) && toTime(c.created_at) >= reviewTime,
  );
  // A later human APPROVED supersedes the old CHANGES_REQUESTED (which keeps its state in the API).
  const approvedLater = reviews.some(
    (r) =>
      String(r.state ?? "").toUpperCase() === REVIEW_STATE_APPROVED &&
      !isBotLogin(r.user?.login, r.user?.type) &&
      toTime(r.submitted_at) > reviewTime,
  );
  return answered || approvedLater ? null : latest;
}

/**
 * Builds the PR conversation comment summarizing an AI review-revision round.
 * The result is capped at `MAX_REVISION_SUMMARY_CHARS`.
 */
export function buildRevisionSummaryComment({
  reviewerLogin,
  reviewUrl,
  iteration,
  maxIterations,
  commitSha,
  summary,
  changedFiles = [],
  resumedFromWait = false,
}: {
  reviewerLogin?: string | null;
  reviewUrl?: string | null;
  iteration: number;
  maxIterations: number;
  commitSha: string;
  summary?: string | null;
  changedFiles?: string[];
  /** When true, notes that this round was resumed from `Wait` by a human `status:ready`. */
  resumedFromWait?: boolean;
}): string {
  const mention = reviewerLogin ? `@${reviewerLogin} ` : "";
  const reviewRef = reviewUrl ? `[レビュー](${reviewUrl})` : "レビュー";
  const summaryText =
    String(summary ?? "").trim() || "（要約生成に失敗しました）";
  const files = changedFiles.map((f) => f.trim()).filter(Boolean);
  const fileList =
    files.length > 0 ? files.map((f) => `- \`${f}\``).join("\n") : "- (なし)";

  const body = [
    REVISION_SUMMARY_COMMENT_MARKER,
    `🔧 ${mention}${reviewRef}の指摘（Round ${iteration}/${maxIterations}）を反映しました。`,
    ...(resumedFromWait
      ? ["⏯️ `Wait` から人間の再開指示（`status:ready`）を受けて対応しました。"]
      : []),
    "",
    `**コミット**: ${commitSha}`,
    "",
    "### 修正サマリー",
    summaryText,
    "",
    "### 変更ファイル",
    fileList,
  ].join("\n");

  if (body.length <= MAX_REVISION_SUMMARY_CHARS) return body;
  const notice = "\n\n…(文字数上限のため省略)";
  return body.slice(0, MAX_REVISION_SUMMARY_CHARS - notice.length) + notice;
}

/**
 * Evaluates whether a `changes_requested` PR review should trigger an autonomous
 * AI revision round (`InReview` -> `InProgress` -> `InReview`) or escalate to `Wait`.
 */
export function evaluateReviewRevisionEligibility({
  prState,
  prLabels = [],
  linkedIssueLabels = [],
  reviews = [],
  inlineComments = [],
  targetReviewId,
  maxReviewIterations = DEFAULT_MAX_REVIEW_ITERATIONS,
  aiLabel = DEFAULT_AI_LABEL,
}: {
  prState: string;
  prLabels?: string[];
  linkedIssueLabels?: string[];
  reviews?: GitHubPullRequestReview[];
  inlineComments?: GitHubPullRequestReviewComment[];
  targetReviewId?: number | null;
  maxReviewIterations?: number;
  aiLabel?: string;
}): ReviewRevisionDecision {
  const maxIterations = normalizeMaxReviewIterations(maxReviewIterations);

  if (String(prState ?? "").toLowerCase() !== PR_STATE_OPEN) {
    return {
      shouldRevise: false,
      escalateToWait: false,
      iteration: 0,
      maxIterations,
      reason: `PR state is "${prState}" (must be open).`,
    };
  }

  const isAiOwned =
    hasAiLabel(prLabels, aiLabel) || hasAiLabel(linkedIssueLabels, aiLabel);
  if (!isAiOwned) {
    return {
      shouldRevise: false,
      escalateToWait: false,
      iteration: 0,
      maxIterations,
      reason: `Neither PR nor linked Issue carries "${aiLabel}" label; skipping AI revision.`,
    };
  }

  const humanChangesRequested = reviews.filter(
    (r) =>
      String(r.state ?? "").toUpperCase() === REVIEW_STATE_CHANGES_REQUESTED &&
      !isBotLogin(r.user?.login, r.user?.type),
  );

  if (targetReviewId) {
    const matched = reviews.find((r) => r.id === targetReviewId);
    if (matched && isBotLogin(matched.user?.login, matched.user?.type)) {
      return {
        shouldRevise: false,
        escalateToWait: false,
        iteration: humanChangesRequested.length,
        maxIterations,
        reason: "Review was submitted by a bot account; ignoring to prevent loops.",
      };
    }
  }

  const iteration = Math.max(1, humanChangesRequested.length);
  if (iteration > maxIterations) {
    return {
      shouldRevise: false,
      escalateToWait: true,
      iteration,
      maxIterations,
      reason: `自動手直し回数が上限（${maxIterations}回）を超過しました（今回: ${iteration}回目）。人間の直接確認・修正をお願いします。`,
    };
  }

  const feedbackMarkdown = formatPullRequestReviewFeedback({
    reviews,
    inlineComments,
    targetReviewId,
  });
  if (!feedbackMarkdown) {
    return {
      shouldRevise: false,
      escalateToWait: true,
      iteration,
      maxIterations,
      reason:
        "変更要求（Request changes）に具体的なコメント本文やインライン指摘が含まれていないため、修正内容を特定できませんでした。コメントを追記のうえ再度ご指示ください。",
    };
  }

  return {
    shouldRevise: true,
    escalateToWait: false,
    iteration,
    maxIterations,
    reason: `Proceeding with AI PR revision (round ${iteration}/${maxIterations}).`,
  };
}

/**
 * Determines whether an approved PR can be squash-merged immediately, should attempt
 * automatic rebase onto the latest base branch, or must escalate directly to `Wait`.
 */
export function evaluateMergeConflictAction({
  mergeable,
  mergeableState = "",
  autoRebaseOnConflict = DEFAULT_AUTO_REBASE_ON_CONFLICT,
}: {
  mergeable?: boolean | null;
  mergeableState?: string | null;
  autoRebaseOnConflict?: boolean;
}): MergeConflictActionDecision {
  const state = String(mergeableState ?? "").trim().toLowerCase();
  const isConflicted =
    mergeable === false || state === PR_MERGEABLE_STATE_DIRTY;
  const isBehind = state === PR_MERGEABLE_STATE_BEHIND;

  if (isConflicted || isBehind) {
    if (autoRebaseOnConflict) {
      return {
        action: "rebase_and_merge",
        reason: isConflicted
          ? `PR has merge conflicts (mergeable=${String(mergeable)}, mergeable_state="${state}"); attempting automatic rebase and verification.`
          : `PR branch is behind base branch (mergeable_state="${state}"); attempting automatic rebase and verification.`,
      };
    }
    return {
      action: "escalate_wait",
      reason: isConflicted
        ? "ベースブランチとのマージコンフリクトが検出され、自動リベース（`guardrails.autoRebaseOnConflict`）が無効のため `Wait` へ退避しました。"
        : "ベースブランチの更新取り込みが必要ですが、自動リベース（`guardrails.autoRebaseOnConflict`）が無効のため `Wait` へ退避しました。",
    };
  }

  return {
    action: "merge_direct",
    reason: `PR appears mergeable (mergeable=${String(mergeable)}, mergeable_state="${state || "clean"}").`,
  };
}

/**
 * Checks whether AI-assisted textual conflict resolution during `git rebase` is safe to attempt:
 * requires non-empty conflicted files, active Anthropic credentials, and ZERO protected paths.
 */
export function canAttemptAiConflictResolution({
  conflictedFiles,
  protectedGlobs = [],
  hasAnthropicAuth,
}: {
  conflictedFiles: string[];
  protectedGlobs?: string[];
  hasAnthropicAuth: boolean;
}): { allowed: boolean; reason: string } {
  if (conflictedFiles.length === 0) {
    return { allowed: false, reason: "No conflicted files reported." };
  }

  for (const filePath of conflictedFiles) {
    const matched = matchesAnyGlob(filePath, protectedGlobs);
    if (matched.length > 0) {
      return {
        allowed: false,
        reason: `保護パス（\`${filePath}\`: ${matched.join(", ")}）にコンフリクトが発生しているため、AI による自動解消を行わず人間の判断へ委ねます。`,
      };
    }
  }

  if (!hasAnthropicAuth) {
    return {
      allowed: false,
      reason:
        "同一箇所のテキスト競合が発生し、`approve-release` ワークフローに Anthropic 認証情報が未設定のため自動競合解消をスキップしました。",
    };
  }

  return {
    allowed: true,
    reason: `All ${conflictedFiles.length} conflicted file(s) are outside protectedGlobs and Anthropic auth is available.`,
  };
}

const CONFLICT_MARKER_LINE_RE = /^(?:<{7}|={7}|>{7})(?:\s|$)/m;

export function hasUnresolvedConflictMarkers(content: string): boolean {
  return CONFLICT_MARKER_LINE_RE.test(String(content ?? ""));
}

/**
 * Identifies automated status/audit comments generated by the AI Loop engine itself
 * (even when posted via a PAT user account without a `[bot]` suffix).
 */
export function isAutomatedSystemComment(body?: string | null): boolean {
  const trimmed = String(body ?? "").trim();
  if (!trimmed) return false;
  return AUTOMATED_SYSTEM_COMMENT_PREFIXES.some((prefix) =>
    trimmed.startsWith(prefix),
  );
}

/**
 * Extracts and formats chronological human comments on an Issue (filtering out `[bot]`
 * accounts and automated AI Loop status banners) so `Wait` answers and follow-up instructions
 * carry forward into Spec Writer, Implementer, Acceptance Checker, and Review Judge prompts.
 * Truncates oldest entries first when exceeding `maxTotalChars` so the latest instructions survive.
 */
export function formatHumanIssueComments(
  comments: GitHubComment[] = [],
  maxTotalChars: number = MAX_ISSUE_COMMENTS_CONTEXT_CHARS,
): string {
  const humanEntries = comments
    .filter((c) => {
      const text = String(c.body ?? "").trim();
      if (!text) return false;
      if (isBotLogin(c.user?.login, c.user?.type)) return false;
      if (isAutomatedSystemComment(text)) return false;
      return true;
    })
    .map((c, idx) => {
      const author = c.user?.login || "human";
      const timestamp = c.created_at ? ` (${c.created_at})` : "";
      const rawBody = String(c.body ?? "").trim();
      const body =
        rawBody.length > MAX_SINGLE_ISSUE_COMMENT_CHARS
          ? `${rawBody.slice(0, MAX_SINGLE_ISSUE_COMMENT_CHARS)}\n...(長文のため省略)`
          : rawBody;
      return `### コメント ${idx + 1}: @${author}${timestamp}\n${body}`;
    });

  if (humanEntries.length === 0) {
    return "(補足コメントなし)";
  }

  const keptFromNewest: string[] = [];
  let currentLength = 0;
  let omittedCount = 0;

  for (let i = humanEntries.length - 1; i >= 0; i--) {
    const entry = humanEntries[i];
    const sepLength = keptFromNewest.length > 0 ? 2 : 0;
    if (
      keptFromNewest.length > 0 &&
      currentLength + sepLength + entry.length > maxTotalChars
    ) {
      omittedCount = i + 1;
      break;
    }
    if (keptFromNewest.length === 0 && entry.length > maxTotalChars) {
      keptFromNewest.unshift(entry.slice(0, maxTotalChars));
      omittedCount = i;
      break;
    }
    keptFromNewest.unshift(entry);
    currentLength += sepLength + entry.length;
  }

  const joined = keptFromNewest.join("\n\n");
  return omittedCount > 0
    ? `*(古いコメント ${omittedCount} 件は文字数上限のため省略されました)*\n\n${joined}`
    : joined;
}

function normalizeStatusComparisonKey(value: string): string {
  return String(value ?? "").toLowerCase().replace(/[\s_-]+/g, "");
}

/**
 * Maps a Projects v2 `Status` single-select option display name (e.g. `"InReview"` or `"Ready"`)
 * back to the canonical `KanbanStatusKey` (`"inreview"` | `"ready"` | ...).
 */
export function resolveStatusKeyFromBoardOption(
  optionName: string | null | undefined,
  statuses: BoardStatusesConfig,
): KanbanStatusKey | "" {
  const clean = normalizeStatusComparisonKey(optionName ?? "");
  if (!clean) return "";

  const entries = Object.entries(statuses) as Array<[KanbanStatusKey, string]>;
  for (const [key, displayName] of entries) {
    if (
      normalizeStatusComparisonKey(displayName) === clean ||
      normalizeStatusComparisonKey(key) === clean
    ) {
      return key;
    }
  }
  return "";
}

/**
 * Evaluates drift between an Open Issue's `status:*` label and its Projects v2 `Status` column,
 * determining an idempotent, loop-free reconciliation direction (`none` | `board_to_label` | `label_to_board`).
 */
export function evaluateKanbanDriftItem({
  issueNumber,
  issueState,
  currentLabels = [],
  issueEvents = [],
  boardStatusOptionName = "",
  boardStatusUpdatedAt,
  statuses,
  reconcileMode = DEFAULT_KANBAN_RECONCILE_MODE,
  nowMs = Date.now(),
  graceMs = RECONCILE_IN_FLIGHT_GRACE_MS,
}: {
  issueNumber: number;
  issueState: string;
  currentLabels?: string[];
  issueEvents?: GitHubIssueEvent[];
  boardStatusOptionName?: string;
  boardStatusUpdatedAt?: string;
  statuses: BoardStatusesConfig;
  reconcileMode?: KanbanReconcileMode;
  nowMs?: number;
  graceMs?: number;
}): KanbanDriftDecision {
  if (String(issueState ?? "").toLowerCase() !== PR_STATE_OPEN) {
    return {
      issueNumber,
      direction: "none",
      targetStatusKey: "",
      issueStatusKey: "",
      boardStatusKey: "",
      reason: `Issue #${issueNumber} is not open (state="${issueState}").`,
    };
  }

  const latestStatusRaw = pickLatestPrefixedValue(
    currentLabels,
    LABEL_PREFIX_STATUS,
    VALID_STATUS_KEYS,
    issueEvents,
  );
  const issueStatusKey = (latestStatusRaw as KanbanStatusKey) || "";
  const boardStatusKey = resolveStatusKeyFromBoardOption(
    boardStatusOptionName,
    statuses,
  );

  if (!issueStatusKey && !boardStatusKey) {
    return {
      issueNumber,
      direction: "none",
      targetStatusKey: "",
      issueStatusKey: "",
      boardStatusKey: "",
      reason: `Issue #${issueNumber} has neither a status:* label nor a board Status.`,
    };
  }

  const statusLabelCount = currentLabels.filter((l) =>
    String(l).trim().toLowerCase().startsWith(LABEL_PREFIX_STATUS),
  ).length;

  if (issueStatusKey === boardStatusKey) {
    if (statusLabelCount > 1) {
      return {
        issueNumber,
        direction: "board_to_label",
        targetStatusKey: issueStatusKey,
        issueStatusKey,
        boardStatusKey,
        reason: `Issue #${issueNumber} matches board Status "${boardStatusKey}" but has ${statusLabelCount} status:* labels; pruning stale status labels.`,
      };
    }
    return {
      issueNumber,
      direction: "none",
      targetStatusKey: issueStatusKey,
      issueStatusKey,
      boardStatusKey,
      reason: `Issue #${issueNumber} label and board Status ("${boardStatusKey}") are aligned.`,
    };
  }

  // Missing on board (or board Status unset) while Issue has a status:* label -> populate board
  if (issueStatusKey && !boardStatusKey) {
    return {
      issueNumber,
      direction: "label_to_board",
      targetStatusKey: issueStatusKey,
      issueStatusKey,
      boardStatusKey,
      reason: `Issue #${issueNumber} has label "status:${issueStatusKey}" while board Status is unset; syncing label -> board.`,
    };
  }

  // Board has Status while Issue has no status:* label -> populate Issue label
  if (!issueStatusKey && boardStatusKey) {
    return {
      issueNumber,
      direction: "board_to_label",
      targetStatusKey: boardStatusKey,
      issueStatusKey,
      boardStatusKey,
      reason: `Issue #${issueNumber} has board Status "${boardStatusKey}" while Issue has no status:* label; syncing board -> label.`,
    };
  }

  // Both exist and differ: check in-flight grace window on recent Issue label changes
  const targetLabelLower = `${LABEL_PREFIX_STATUS}${issueStatusKey}`;
  let latestLabelTimeMs = Number.NaN;
  for (const ev of issueEvents) {
    if (
      ev.event === ISSUE_EVENT_LABELED &&
      ev.label?.name?.trim().toLowerCase() === targetLabelLower &&
      ev.created_at
    ) {
      const parsed = Date.parse(ev.created_at);
      if (
        Number.isFinite(parsed) &&
        (!Number.isFinite(latestLabelTimeMs) || parsed > latestLabelTimeMs)
      ) {
        latestLabelTimeMs = parsed;
      }
    }
  }

  if (
    graceMs > 0 &&
    Number.isFinite(latestLabelTimeMs) &&
    Math.abs(nowMs - latestLabelTimeMs) <= graceMs
  ) {
    return {
      issueNumber,
      direction: "none",
      targetStatusKey: "",
      issueStatusKey,
      boardStatusKey,
      reason: `Issue #${issueNumber} had a recent status label update within grace window (${graceMs}ms); skipping to avoid racing in-flight sync.`,
    };
  }

  if (reconcileMode === "label-wins") {
    return {
      issueNumber,
      direction: "label_to_board",
      targetStatusKey: issueStatusKey,
      issueStatusKey,
      boardStatusKey,
      reason: `Drift detected on Issue #${issueNumber} (label="${issueStatusKey}", board="${boardStatusKey}"); mode="label-wins" -> restoring board Status to "${issueStatusKey}".`,
    };
  }

  if (reconcileMode === "latest-wins") {
    const boardTimeMs = boardStatusUpdatedAt
      ? Date.parse(boardStatusUpdatedAt)
      : Number.NaN;
    if (
      Number.isFinite(latestLabelTimeMs) &&
      Number.isFinite(boardTimeMs) &&
      latestLabelTimeMs > boardTimeMs
    ) {
      return {
        issueNumber,
        direction: "label_to_board",
        targetStatusKey: issueStatusKey,
        issueStatusKey,
        boardStatusKey,
        reason: `Drift detected on Issue #${issueNumber} (label="${issueStatusKey}" newer than board="${boardStatusKey}"); mode="latest-wins" -> syncing label -> board.`,
      };
    }
    return {
      issueNumber,
      direction: "board_to_label",
      targetStatusKey: boardStatusKey,
      issueStatusKey,
      boardStatusKey,
      reason: `Drift detected on Issue #${issueNumber} (board="${boardStatusKey}" newer than label="${issueStatusKey}"); mode="latest-wins" -> reverse-syncing board -> label.`,
    };
  }

  // Default: "board-wins" (direct card drag on Kanban updates Issue status:* label)
  return {
    issueNumber,
    direction: "board_to_label",
    targetStatusKey: boardStatusKey,
    issueStatusKey,
    boardStatusKey,
    reason: `Drift detected on Issue #${issueNumber} (board="${boardStatusKey}", label="${issueStatusKey}"); mode="board-wins" -> reverse-syncing board -> label.`,
  };
}

/**
 * Formats the human-facing note about the Project integration branch that is embedded in
 * the parent Issue's decomposition section and the decomposition-complete comment.
 * Kept as a pure function so the rendered Markdown can be verified from `tests/`.
 */
export function formatProjectBranchNote({
  projectBranch,
  baseBranch,
}: {
  projectBranch: string;
  baseBranch: string;
}): string {
  return `統合ブランチ: \`${projectBranch}\`（base: \`${baseBranch}\`）— 子 Issue の PR はこのブランチ向けに作成されます。`;
}

/**
 * Formats the PR body note describing the base branch of an AI implementation PR.
 * Returns an empty string for default-branch PRs (keeping the existing body unchanged) and a
 * note with the parent Project number and integration branch name for Project-branch PRs.
 */
export function formatPullRequestBaseBranchNote({
  decision,
  parentIssueNumber,
}: {
  decision: ImplementationBaseBranchDecision;
  parentIssueNumber?: number | null;
}): string {
  if (
    !decision.isProjectBranch ||
    parentIssueNumber === null ||
    parentIssueNumber === undefined ||
    !Number.isInteger(parentIssueNumber) ||
    parentIssueNumber <= 0
  ) {
    return "";
  }
  return `\n\n> 🔀 親 Project #${parentIssueNumber} の統合ブランチ向け PR です（base: \`${decision.baseBranch}\`）。`;
}
