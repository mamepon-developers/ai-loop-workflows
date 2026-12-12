import { injectable } from "inversify";
import { STATE_TRANSITIONS } from "../../../core/entities/constants/index.ts";
import type {
  StateTransitionRuleDto,
  TransitionEvaluationResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  type KanbanStatus,
  TextVo,
  TransitionEvaluationOutcomeVo,
} from "../../../core/entities/vo/index.ts";
import type {
  EvaluateTransitionInput,
  IStateTransitionLogic,
} from "../interfaces/IStateTransitionLogic.ts";

const result = (
  outcome:
    | "accepted"
    | "skipped_unmatched"
    | "skipped_untrusted"
    | "escalate_wait",
  rule: StateTransitionRuleDto | null,
  to: KanbanStatus | null,
): TransitionEvaluationResultDto => ({
  outcome: new TransitionEvaluationOutcomeVo(outcome),
  stage: rule ? new TextVo(rule.stage.getValue()) : null,
  expectedFrom: rule ? rule.from : [],
  to,
});

@injectable()
export class StateTransitionLogic implements IStateTransitionLogic {
  evaluateTransition(
    input: EvaluateTransitionInput,
  ): TransitionEvaluationResultDto {
    const candidates = STATE_TRANSITIONS.filter(
      (r) => r.stage.getValue() === input.stage && r.on.equals(input.event),
    );
    if (candidates.length === 0) return result("skipped_unmatched", null, null);
    const trustedOk = candidates.filter(
      (r) =>
        r.actor.getValue() !== "trusted_collaborator" || input.actorTrusted,
    );
    const first = candidates[0];
    if (trustedOk.length === 0) {
      return result("skipped_untrusted", first ?? null, null);
    }
    const matched = trustedOk.find(
      (r) =>
        input.currentStatus !== null &&
        r.from.some((f) => f.equals(input.currentStatus)),
    );
    if (!matched)
      return result("skipped_unmatched", trustedOk[0] ?? null, null);
    const guard = matched.guard.getValue();
    const guardOk =
      guard === "none" ||
      (input.satisfiedGuards ?? []).some((g) => g.getValue() === guard);
    return guardOk
      ? result("accepted", matched, matched.to)
      : result("escalate_wait", matched, matched.onFailure);
  }

  assertValidTransition(
    stage: string,
    from: KanbanStatus,
    to: KanbanStatus,
  ): StateTransitionRuleDto {
    const rule = STATE_TRANSITIONS.find(
      (r) =>
        r.stage.getValue() === stage &&
        r.from.some((f) => f.equals(from)) &&
        (r.to.equals(to) || r.onFailure.equals(to)),
    );
    if (!rule) {
      throw new Error(
        `状態遷移表にない遷移です: ${stage} ${from.getValue()} -> ${to.getValue()}`,
      );
    }
    return rule;
  }
}
