import { ErrorCode, fail, type LogicResult, ok } from "../errors/index.ts";
import {
  FlagVo,
  PositiveIntVo,
  TextVo,
  THINK_RESULT_STATUSES,
  type ThinkResultStatus,
  ThinkResultStatusVo,
} from "../vo/index.ts";

export const THINK_RESULT_SCHEMA_VERSION = 1;
export { THINK_RESULT_STATUSES };

/** Quality gate outcome reported by Think. */
export interface ThinkQualityGateResultDto {
  readonly name: TextVo;
  readonly passed: FlagVo;
}

/** Acceptance criterion outcome reported by Think. */
export interface ThinkAcceptanceCriterionResultDto {
  readonly criterion: TextVo;
  readonly satisfied: FlagVo;
}

/** Result JSON emitted by the Think stage. */
export interface ThinkResultDto {
  readonly schemaVersion: PositiveIntVo;
  readonly status: ThinkResultStatusVo;
  readonly qualityGates: readonly ThinkQualityGateResultDto[];
  readonly acceptanceCriteria: readonly ThinkAcceptanceCriterionResultDto[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

function parseList<T>(
  value: unknown,
  keys: readonly [string, string],
  build: (a: string, b: boolean) => T,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const items: T[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || !hasOnlyKeys(entry, keys)) return null;
    const rawA = entry[keys[0]];
    const rawB = entry[keys[1]];
    const a =
      rawA instanceof TextVo
        ? rawA.getValue()
        : typeof rawA === "string"
          ? rawA
          : null;
    const b =
      rawB instanceof FlagVo
        ? rawB.getValue()
        : typeof rawB === "boolean"
          ? rawB
          : null;
    if (a === null || b === null) return null;
    items.push(build(a, b));
  }
  return items;
}

/** Serializes a `ThinkResultDto` into plain JSON suitable for artifact storage and `parseThinkResult`. */
export function serializeThinkResult(dto: ThinkResultDto): string {
  return JSON.stringify({
    schemaVersion: dto.schemaVersion.getValue(),
    status: dto.status.getValue(),
    qualityGates: dto.qualityGates.map((g) => ({
      name: g.name.getValue(),
      passed: g.passed.getValue(),
    })),
    acceptanceCriteria: dto.acceptanceCriteria.map((c) => ({
      criterion: c.criterion.getValue(),
      satisfied: c.satisfied.getValue(),
    })),
  });
}

/** Parses untrusted JSON (or an existing `ThinkResultDto`) into a VO-composed `ThinkResultDto`, rejecting schema violations, unknown fields and type mismatches. */
export function parseThinkResult(input: unknown): LogicResult<ThinkResultDto> {
  const invalid = (reason: string) =>
    fail<ThinkResultDto>(ErrorCode.ValidationError, `ThinkResult: ${reason}`);
  if (!isRecord(input)) return invalid("object expected");
  if (
    !hasOnlyKeys(input, [
      "schemaVersion",
      "status",
      "qualityGates",
      "acceptanceCriteria",
    ])
  ) {
    return invalid("unknown field");
  }
  const rawVersion =
    input.schemaVersion instanceof PositiveIntVo
      ? input.schemaVersion.getValue()
      : input.schemaVersion;
  if (rawVersion !== THINK_RESULT_SCHEMA_VERSION) {
    return invalid("unsupported schemaVersion");
  }
  const rawStatus =
    input.status instanceof ThinkResultStatusVo
      ? input.status.getValue()
      : input.status;
  if (
    typeof rawStatus !== "string" ||
    !(THINK_RESULT_STATUSES as readonly string[]).includes(rawStatus)
  ) {
    return invalid("invalid status");
  }
  const qualityGates = parseList(
    input.qualityGates,
    ["name", "passed"],
    (name, passed): ThinkQualityGateResultDto => ({
      name: new TextVo(name),
      passed: new FlagVo(passed),
    }),
  );
  if (qualityGates === null) return invalid("invalid qualityGates");
  const acceptanceCriteria = parseList(
    input.acceptanceCriteria,
    ["criterion", "satisfied"],
    (criterion, satisfied): ThinkAcceptanceCriterionResultDto => ({
      criterion: new TextVo(criterion),
      satisfied: new FlagVo(satisfied),
    }),
  );
  if (acceptanceCriteria === null) return invalid("invalid acceptanceCriteria");
  return ok(ErrorCode.Success, {
    schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
    status: new ThinkResultStatusVo(rawStatus as ThinkResultStatus),
    qualityGates,
    acceptanceCriteria,
  });
}
