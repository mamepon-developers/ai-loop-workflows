export interface ReadmeLineRange {
  readonly start: number;
  readonly end: number;
}

export interface ReadmeChangedRanges {
  /** 新側で追加・変更された行範囲（昇順） */
  readonly ranges: readonly ReadmeLineRange[];
  /** 削除のみのハンクで、削除直後に位置する新側の行番号の直前行（昇順） */
  readonly deletedAt: readonly number[];
  /** README.en.md が存在せず全文翻訳が必要な場合 true */
  readonly fullTranslation: boolean;
}

export interface IReadmeTranslationLogic {
  extractChangedRanges(
    unifiedDiff: string,
    englishReadmeExists: boolean,
  ): ReadmeChangedRanges;
}
