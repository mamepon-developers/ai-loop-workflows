/**
 * nullable の表現方針:
 * DTO の任意項目は専用ラッパー VO を作らず、`Vo | null` で表現する（`undefined` は使わない）。
 * 値が存在しない場合は `null` を、存在する場合は有効な VO を保持する。
 * 後続タスクは `Nullable<TitleVo>` のように本型を用いて記述すること。
 */
export type Nullable<V> = V | null;
