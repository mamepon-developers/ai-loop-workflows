import { injectable } from "inversify";
import {
  AUTOMATED_SYSTEM_COMMENT_PREFIXES,
  DEFAULT_KANBAN_RECONCILE_MODE,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
} from "../../../core/entities/constants/index.ts";
import type {
  KanbanStatusValue,
  RiskLevelValue,
} from "../../../core/entities/vo/index.ts";
import {
  KANBAN_STATUS_VALUES,
  KanbanStatus,
  LabelName,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
import type {
  IKanbanLogic,
  IssueCommentInputDto,
  IssueEventInputDto,
  KanbanDriftDecisionDto,
  KanbanSyncDecisionDto,
} from "../interfaces/IKanbanLogic.ts";

const STATUS_SET = new Set<string>(KANBAN_STATUS_VALUES),
  RISK_SET = new Set<string>(["low", "medium", "high"]),
  labelStr = (l: LabelName | string): string =>
    l instanceof LabelName ? l.getValue() : String(l),
  toRiskCase = (s: string): RiskLevelValue =>
    s === "low" ? "Low" : s === "high" ? "High" : "Medium",
  normKey = (v: string): string =>
    String(v ?? "")
      .toLowerCase()
      .replace(/[\s_-]+/g, "");

@injectable()
export class KanbanLogic implements IKanbanLogic {
  pickLatestPrefixedValue(
    labels: readonly (LabelName | string)[],
    prefix: "status:" | "impact:" | "severity:",
    validSuffixes: ReadonlySet<string>,
    issueEvents: readonly IssueEventInputDto[] = [],
    triggerLabel = "",
  ): string {
    const matches: string[] = [];
    for (const raw of labels) {
      const lower = labelStr(raw).trim().toLowerCase(),
        suffix = lower.startsWith(prefix) ? lower.slice(prefix.length) : "";
      if (suffix && validSuffixes.has(suffix) && !matches.includes(suffix))
        matches.push(suffix);
    }
    if (matches.length <= 1) return matches[0] ?? "";
    const candidates = new Set(matches);
    let latest = "",
      highestId = -1;
    for (const ev of issueEvents) {
      const lower =
          ev.event === "labeled" && ev.label?.name
            ? ev.label.name.trim().toLowerCase()
            : "",
        suffix = lower.startsWith(prefix) ? lower.slice(prefix.length) : "";
      if (suffix && candidates.has(suffix) && ev.id >= highestId) {
        highestId = ev.id;
        latest = suffix;
      }
    }
    const trig = triggerLabel.trim().toLowerCase();
    return (
      latest ||
      (trig.startsWith(prefix) && candidates.has(trig.slice(prefix.length))
        ? trig.slice(prefix.length)
        : matches[matches.length - 1])
    );
  }
  resolveLatestStatus(
    labels: readonly (LabelName | string)[],
    issueEvents: readonly IssueEventInputDto[] = [],
    triggerLabel = "",
  ): KanbanStatus | null {
    const key = this.pickLatestPrefixedValue(
      labels,
      LABEL_PREFIX_STATUS,
      STATUS_SET,
      issueEvents,
      triggerLabel,
    );
    return key ? new KanbanStatus(key as KanbanStatusValue) : null;
  }
  resolveStatusFromBoardOption(
    optionName: string | null | undefined,
    statuses: Readonly<Record<KanbanStatusValue, string>>,
  ): KanbanStatus | null {
    const clean = normKey(optionName ?? ""),
      hit = clean
        ? (Object.entries(statuses) as Array<[KanbanStatusValue, string]>).find(
            ([k, d]) => normKey(d) === clean || normKey(k) === clean,
          )
        : undefined;
    return hit ? new KanbanStatus(hit[0]) : null;
  }
  isBotLogin(login?: string | null, userType?: string | null): boolean {
    return (
      String(userType ?? "").toLowerCase() === "bot" ||
      String(login ?? "")
        .trim()
        .toLowerCase()
        .endsWith("[bot]")
    );
  }
  isAutomatedSystemComment(body?: string | null): boolean {
    const t = String(body ?? "").trim();
    return (
      Boolean(t) &&
      AUTOMATED_SYSTEM_COMMENT_PREFIXES.some((p) => t.startsWith(p))
    );
  }

  formatHumanIssueComments(
    comments: readonly IssueCommentInputDto[],
    maxTotalChars = 12_000,
  ): string {
    const entries = comments
      .filter((c) => {
        const t = String(c.body ?? "").trim();
        return (
          Boolean(t) &&
          !this.isBotLogin(c.user?.login, c.user?.type) &&
          !this.isAutomatedSystemComment(t)
        );
      })
      .map((c, i) => {
        const raw = String(c.body ?? "").trim();
        return `### コメント ${i + 1}: @${c.user?.login || "human"}${c.created_at ? ` (${c.created_at})` : ""}\n${raw.length > 4_000 ? `${raw.slice(0, 4_000)}\n...(長文のため省略)` : raw}`;
      });
    if (entries.length === 0) return "(補足コメントなし)";
    const kept: string[] = [];
    let len = 0,
      omitted = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i],
        sep = kept.length > 0 ? 2 : 0;
      if (kept.length > 0 && len + sep + e.length > maxTotalChars) {
        omitted = i + 1;
        break;
      }
      if (kept.length === 0 && e.length > maxTotalChars) {
        kept.unshift(e.slice(0, maxTotalChars));
        omitted = i;
        break;
      }
      kept.unshift(e);
      len += sep + e.length;
    }
    return omitted > 0
      ? `*(古いコメント ${omitted} 件は文字数上限のため省略されました)*\n\n${kept.join("\n\n")}`
      : kept.join("\n\n");
  }

  resolveKanbanSyncIntent({
    eventAction,
    triggerLabel = "",
    currentLabels,
    issueEvents = [],
    hasParent = false,
    subIssueCount = 0,
  }: Parameters<
    IKanbanLogic["resolveKanbanSyncIntent"]
  >[0]): KanbanSyncDecisionDto {
    const action = String(eventAction ?? "")
        .trim()
        .toLowerCase(),
      imp = this.pickLatestPrefixedValue(
        currentLabels,
        LABEL_PREFIX_IMPACT,
        RISK_SET,
        issueEvents,
        triggerLabel,
      ),
      sev = this.pickLatestPrefixedValue(
        currentLabels,
        LABEL_PREFIX_SEVERITY,
        RISK_SET,
        issueEvents,
        triggerLabel,
      );
    const impact = imp ? new RiskImpact(toRiskCase(imp)) : null,
      severity = sev ? new RiskSeverity(toRiskCase(sev)) : null;
    if (action === "closed") {
      const prev = this.resolveLatestStatus(currentLabels, issueEvents),
        isProj =
          !hasParent &&
          (prev?.equals(KanbanStatus.Project) ||
            prev?.equals(KanbanStatus.Done) ||
            subIssueCount > 0);
      return {
        shouldSync: true,
        status: isProj ? KanbanStatus.Done : KanbanStatus.Release,
        impact,
        severity,
        reason: isProj ? "Project closed -> Done." : "Task closed -> Release.",
      };
    }
    if (action !== "labeled")
      return {
        shouldSync: false,
        status: null,
        impact: null,
        severity: null,
        reason: `Unsupported action "${eventAction}".`,
      };
    const status = this.resolveLatestStatus(
        currentLabels,
        issueEvents,
        triggerLabel,
      ),
      trig = triggerLabel.trim().toLowerCase();
    const statusCount = currentLabels.filter((l) =>
      labelStr(l).trim().toLowerCase().startsWith(LABEL_PREFIX_STATUS),
    ).length;
    if (
      !trig.startsWith(LABEL_PREFIX_STATUS) &&
      !trig.startsWith(LABEL_PREFIX_IMPACT) &&
      !trig.startsWith(LABEL_PREFIX_SEVERITY) &&
      statusCount <= 1
    )
      return {
        shouldSync: false,
        status: null,
        impact: null,
        severity: null,
        reason: "Untracked label.",
      };
    return status || impact || severity
      ? {
          shouldSync: true,
          status,
          impact,
          severity,
          reason: `Syncing labels (status=${status?.getValue() ?? "none"}).`,
        }
      : {
          shouldSync: false,
          status: null,
          impact: null,
          severity: null,
          reason: "No valid Kanban labels.",
        };
  }

  evaluateKanbanDriftItem({
    issueNumber,
    issueState,
    currentLabels,
    issueEvents = [],
    boardStatusOptionName = "",
    boardStatusUpdatedAt,
    statuses,
    reconcileMode = DEFAULT_KANBAN_RECONCILE_MODE,
    nowMs = Date.now(),
    graceMs = 45_000,
  }: Parameters<
    IKanbanLogic["evaluateKanbanDriftItem"]
  >[0]): KanbanDriftDecisionDto {
    if (String(issueState ?? "").toLowerCase() !== "open")
      return {
        issueNumber,
        direction: "none",
        targetStatus: null,
        issueStatus: null,
        boardStatus: null,
        reason: "Issue not open.",
      };
    const issueStatus = this.resolveLatestStatus(currentLabels, issueEvents),
      boardStatus = this.resolveStatusFromBoardOption(
        boardStatusOptionName,
        statuses,
      );
    if (!issueStatus && !boardStatus)
      return {
        issueNumber,
        direction: "none",
        targetStatus: null,
        issueStatus: null,
        boardStatus: null,
        reason: "No status.",
      };
    const statusCount = currentLabels.filter((l) =>
      labelStr(l).trim().toLowerCase().startsWith(LABEL_PREFIX_STATUS),
    ).length;
    if (issueStatus && boardStatus && issueStatus.equals(boardStatus))
      return statusCount > 1
        ? {
            issueNumber,
            direction: "board_to_label",
            targetStatus: issueStatus,
            issueStatus,
            boardStatus,
            reason: "Pruning duplicate status labels.",
          }
        : {
            issueNumber,
            direction: "none",
            targetStatus: issueStatus,
            issueStatus,
            boardStatus,
            reason: "Aligned.",
          };
    if (issueStatus && !boardStatus)
      return {
        issueNumber,
        direction: "label_to_board",
        targetStatus: issueStatus,
        issueStatus,
        boardStatus: null,
        reason: "Populating unset board Status.",
      };
    if (!issueStatus && boardStatus)
      return {
        issueNumber,
        direction: "board_to_label",
        targetStatus: boardStatus,
        issueStatus: null,
        boardStatus,
        reason: "Populating missing status label.",
      };
    const targetLower = `${LABEL_PREFIX_STATUS}${issueStatus?.getValue() ?? ""}`,
      times = issueEvents
        .filter(
          (e) =>
            e.event === "labeled" &&
            e.label?.name?.trim().toLowerCase() === targetLower &&
            e.created_at,
        )
        .map((e) => Date.parse(e.created_at ?? ""))
        .filter(Number.isFinite);
    const latestMs = times.length > 0 ? Math.max(...times) : Number.NaN,
      boardMs = boardStatusUpdatedAt
        ? Date.parse(boardStatusUpdatedAt)
        : Number.NaN;
    if (
      graceMs > 0 &&
      Number.isFinite(latestMs) &&
      Math.abs(nowMs - latestMs) <= graceMs
    )
      return {
        issueNumber,
        direction: "none",
        targetStatus: null,
        issueStatus,
        boardStatus,
        reason: "Within in-flight grace window.",
      };
    const labelWins =
      reconcileMode === "label-wins" ||
      (reconcileMode === "latest-wins" &&
        Number.isFinite(latestMs) &&
        Number.isFinite(boardMs) &&
        latestMs > boardMs);
    return labelWins
      ? {
          issueNumber,
          direction: "label_to_board",
          targetStatus: issueStatus,
          issueStatus,
          boardStatus,
          reason: `Syncing label -> board (${reconcileMode}).`,
        }
      : {
          issueNumber,
          direction: "board_to_label",
          targetStatus: boardStatus,
          issueStatus,
          boardStatus,
          reason: `Reverse-syncing board -> label (${reconcileMode}).`,
        };
  }
}
