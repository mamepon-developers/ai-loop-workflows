import { ErrorCode, fail, type LogicResult, ok } from "../errors/index.ts";

export const THINK_RESULT_SCHEMA_VERSION = 1;
export const THINK_RESULT_STATUSES = ["success", "failed", "wait"] as const;
export type ThinkResultStatus = (typeof THINK_RESULT_STATUSES)[number];

/** Quality gate outcome reported by Think. */
export interface ThinkQualityGateResultDto {
  readonly name: string;
  readonly passed: boolean;
}

/** Acceptance criterion outcome reported by Think. */
export interface ThinkAcceptanceCriterionResultDto {
  readonly criterion: string;
  readonly satisfied: boolean;
}

/** Result JSON emitted by the Think stage. */
export interface ThinkResultDto {
  readonly schemaVersion: number;
  readonly status: ThinkResultStatus;
  readonly qualityGates: readonly ThinkQualityGateResultDto[];
  readonly acceptanceCriteria: readonly ThinkAcceptanceCriterionResultDto[];
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(record: UnknownRecord, keys: readonly string[]): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

function parseList<T>(
  value: unknown,
  keys: readonly [string, string],
  kind: "boolean",
  build: (a: string, b: boolean) => T,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const items: T[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || !hasOnlyKeys(entry, keys)) return null;
    const a = entry[keys[0]];
    const b = entry[keys[1]];
    if (typeof a !== "string" || typeof b !== kind) return null;
    items.push(build(a, b as boolean));
  }
  return items;
}

/** Parses untrusted JSON into a ThinkResultDto, rejecting schema violations, unknown fields and type mismatches. */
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
  if (input.schemaVersion !== THINK_RESULT_SCHEMA_VERSION) {
    return invalid("unsupported schemaVersion");
  }
  const status = input.status;
  if (
    typeof status !== "string" ||
    !(THINK_RESULT_STATUSES as readonly string[]).includes(status)
  ) {
    return invalid("invalid status");
  }
  const qualityGates = parseList(
    input.qualityGates,
    ["name", "passed"],
    "boolean",
    (name, passed): ThinkQualityGateResultDto => ({ name, passed }),
  );
  if (qualityGates === null) return invalid("invalid qualityGates");
  const acceptanceCriteria = parseList(
    input.acceptanceCriteria,
    ["criterion", "satisfied"],
    "boolean",
    (criterion, satisfied): ThinkAcceptanceCriterionResultDto => ({
      criterion,
      satisfied,
    }),
  );
  if (acceptanceCriteria === null) return invalid("invalid acceptanceCriteria");
  return ok(ErrorCode.Success, {
    schemaVersion: THINK_RESULT_SCHEMA_VERSION,
    status: status as ThinkResultStatus,
    qualityGates,
    acceptanceCriteria,
  });
}
