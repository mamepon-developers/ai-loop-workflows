import { ValueObject } from "./ValueObject.ts";

/** 汎用文字列 VO。文字列型であれば空文字も許容する（制約なし）。 */
export class TextVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    return typeof value === "string";
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

/** タイトル VO。空文字・空白のみの文字列は不正（Issue / PR タイトル等）。 */
export class TitleVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    return typeof value === "string" && value.trim().length > 0;
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

/** 本文 VO。空文字を許可する（Issue / PR 本文は空でありうるため）。 */
export class BodyVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    return typeof value === "string";
  }
}
