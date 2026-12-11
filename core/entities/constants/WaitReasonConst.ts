/**
 * Deterministic categories describing why an issue was moved to `Wait`.
 * Callers pass a category based on structured information (which branch ran),
 * never by pattern-matching exception messages.
 */
export const WaitReasonCategory = {
  HumanDecisionRequired: "human_decision_required",
  GateRejected: "gate_rejected",
  ReviewLimitExceeded: "review_limit_exceeded",
  ExecutionError: "execution_error",
  ReleaseHold: "release_hold",
} as const;

export type WaitReasonCategory =
  (typeof WaitReasonCategory)[keyof typeof WaitReasonCategory];
