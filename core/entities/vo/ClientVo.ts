import type { Nullable } from "./NullableVo.ts";
import { TextVo } from "./TextVo.ts";
import { ValueObject } from "./ValueObject.ts";

export const ITEM_STATE_VALUES = ["open", "closed"] as const;
export type ItemStateValue = (typeof ITEM_STATE_VALUES)[number];

/** トラッカー非依存の Issue / Pull Request 開閉状態 VO（`open` / `closed`）。 */
export class ItemStateVo extends ValueObject<ItemStateValue> {
  static readonly Open = new ItemStateVo("open");
  static readonly Closed = new ItemStateVo("closed");

  static from(raw?: unknown): ItemStateVo {
    if (raw instanceof ItemStateVo) return raw;
    return String(raw ?? "open")
      .trim()
      .toLowerCase() === "closed"
      ? ItemStateVo.Closed
      : ItemStateVo.Open;
  }

  protected validator(value: ItemStateValue): boolean {
    return (
      typeof value === "string" &&
      (ITEM_STATE_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const ISSUE_STATE_FILTER_VALUES = ["open", "closed", "all"] as const;
export type IssueStateFilterValue = (typeof ISSUE_STATE_FILTER_VALUES)[number];

/** Issue 一覧取得時の状態フィルタ VO（`open` / `closed` / `all`）。 */
export class IssueStateFilterVo extends ValueObject<IssueStateFilterValue> {
  static readonly Open = new IssueStateFilterVo("open");
  static readonly Closed = new IssueStateFilterVo("closed");
  static readonly All = new IssueStateFilterVo("all");

  protected validator(value: IssueStateFilterValue): boolean {
    return (
      typeof value === "string" &&
      (ISSUE_STATE_FILTER_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const BRANCH_CREATE_RESULT_VALUES = ["created", "exists"] as const;
export type BranchCreateResultValue =
  (typeof BRANCH_CREATE_RESULT_VALUES)[number];

/** リモートブランチ作成結果 VO（`created` / `exists`）。 */
export class BranchCreateResultVo extends ValueObject<BranchCreateResultValue> {
  static readonly Created = new BranchCreateResultVo("created");
  static readonly Exists = new BranchCreateResultVo("exists");

  protected validator(value: BranchCreateResultValue): boolean {
    return (
      typeof value === "string" &&
      (BRANCH_CREATE_RESULT_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const LABEL_TARGET_VALUES = ["issue", "pull_request"] as const;
export type LabelTargetValue = (typeof LABEL_TARGET_VALUES)[number];

/** ラベル付与対象種別 VO（`issue` / `pull_request`）。 */
export class LabelTargetVo extends ValueObject<LabelTargetValue> {
  static readonly Issue = new LabelTargetVo("issue");
  static readonly PullRequest = new LabelTargetVo("pull_request");

  protected validator(value: LabelTargetValue): boolean {
    return (
      typeof value === "string" &&
      (LABEL_TARGET_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

const HEX_COLOR_PATTERN = /^[0-9a-fA-F]{6}$/;

/** ラベル定義用の 6 桁 16 進カラーコード VO（`#` なし、例: `5319e7`）。 */
export class LabelColorVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    return typeof value === "string" && HEX_COLOR_PATTERN.test(value);
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export type ClientActorPlain = {
  readonly login: string | null;
  readonly type: string | null;
};

export type ClientActorMembers = {
  readonly login: Nullable<TextVo>;
  readonly type: Nullable<TextVo>;
};

/** トラッカー上のアクター（作成者・投稿者）を表す不変構造体 VO。 */
export class ClientActorVo extends ValueObject<ClientActorMembers> {
  constructor(members: ClientActorMembers) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({ ...members })
        : members) as ClientActorMembers,
    );
  }

  static fromPlain(
    raw?: {
      readonly login?: string | null;
      readonly type?: string | null;
    } | null,
  ): ClientActorVo | null {
    if (raw === null || raw === undefined || typeof raw !== "object")
      return null;
    return new ClientActorVo({
      login:
        raw.login === null || raw.login === undefined
          ? null
          : new TextVo(String(raw.login)),
      type:
        raw.type === null || raw.type === undefined
          ? null
          : new TextVo(String(raw.type)),
    });
  }

  protected validator(members: ClientActorMembers): boolean {
    if (
      typeof members !== "object" ||
      members === null ||
      Array.isArray(members)
    )
      return false;
    const keys = Object.keys(members);
    if (keys.length !== 2 || !("login" in members) || !("type" in members))
      return false;
    const okField = (v: Nullable<TextVo>): boolean =>
      v === null || (v instanceof TextVo && v.isValid());
    return okField(members.login) && okField(members.type);
  }

  override equals(
    other: ValueObject<ClientActorMembers> | null | undefined,
  ): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const a = this.value,
      b = other.getValue();
    if (
      typeof a !== "object" ||
      a === null ||
      typeof b !== "object" ||
      b === null
    )
      return false;
    const eqField = (x: Nullable<TextVo>, y: Nullable<TextVo>): boolean =>
      x === null || y === null ? x === y : x.equals(y);
    return eqField(a.login, b.login) && eqField(a.type, b.type);
  }

  get login(): Nullable<TextVo> {
    return this.value.login;
  }

  get type(): Nullable<TextVo> {
    return this.value.type;
  }

  toPlain(): ClientActorPlain {
    return {
      login: this.login?.getValue() ?? null,
      type: this.type?.getValue() ?? null,
    };
  }
}
