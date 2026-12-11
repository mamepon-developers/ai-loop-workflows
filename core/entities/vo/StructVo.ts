import { ValueObject } from "./ValueObject.ts";

/** 構造体 VO のメンバー定義。すべてのメンバーが VO である必要がある。 */
export type StructMembers = Readonly<Record<string, ValueObject<unknown>>>;

/**
 * 複数の VO をまとめた不変の構造体 VO 基底クラス。
 * - 不変性: メンバーは浅いコピーを `Object.freeze` して保持する。
 * - 妥当性: すべてのメンバーが VO かつ `isValid()` のときのみ有効。
 * - 等価性: 同一クラスかつ全メンバーが（VO として）等価なときのみ等価。
 */
export abstract class StructVo<T extends StructMembers> extends ValueObject<T> {
  constructor(members: T) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({ ...members })
        : members) as T,
    );
  }

  protected validator(members: T): boolean {
    return (
      typeof members === "object" &&
      members !== null &&
      !Array.isArray(members) &&
      Object.values(members).every(
        (member) => member instanceof ValueObject && member.isValid(),
      )
    );
  }

  override equals(other: ValueObject<T> | null | undefined): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const mine = this.value,
      theirs = other.getValue();
    if (
      typeof mine !== "object" ||
      mine === null ||
      typeof theirs !== "object" ||
      theirs === null
    )
      return false;
    const keys = Object.keys(mine);
    return (
      keys.length === Object.keys(theirs).length &&
      keys.every((key) => {
        const counterpart = theirs[key];
        return counterpart !== undefined && mine[key]?.equals(counterpart);
      })
    );
  }
}
