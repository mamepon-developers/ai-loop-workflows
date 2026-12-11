import { ValueObject } from "./ValueObject.ts";

/** 件数 VO。0 以上の安全な整数のみ許可する（負数・小数・NaN・Infinity は不正）。上限は設けない。 */
export class CountVo extends ValueObject<number> {
  protected validator(value: number): boolean {
    return (
      typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    );
  }
}
