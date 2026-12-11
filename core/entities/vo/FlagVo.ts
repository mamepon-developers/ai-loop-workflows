import { ValueObject } from "./ValueObject.ts";

/** 真偽値 VO。boolean 型のみ許可する。 */
export class FlagVo extends ValueObject<boolean> {
  protected validator(value: boolean): boolean {
    return typeof value === "boolean";
  }
}
