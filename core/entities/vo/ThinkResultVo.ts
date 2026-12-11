import { ValueObject } from "./ValueObject.ts";

export const THINK_RESULT_STATUSES = ["success", "failed", "wait"] as const;
export type ThinkResultStatus = (typeof THINK_RESULT_STATUSES)[number];

/** Value Object representing the status reported by a Think stage (`"success" | "failed" | "wait"`). */
export class ThinkResultStatusVo extends ValueObject<ThinkResultStatus> {
  static readonly Success = new ThinkResultStatusVo("success");
  static readonly Failed = new ThinkResultStatusVo("failed");
  static readonly Wait = new ThinkResultStatusVo("wait");

  protected validator(value: ThinkResultStatus): boolean {
    return (
      typeof value === "string" &&
      (THINK_RESULT_STATUSES as readonly string[]).includes(value)
    );
  }

  static of(raw: string): ThinkResultStatusVo {
    return new ThinkResultStatusVo(raw as ThinkResultStatus);
  }
}
