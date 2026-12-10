import { injectable } from "inversify";
import type {
  IReadmeTranslationLogic,
  ReadmeChangedRanges,
  ReadmeLineRange,
} from "../interfaces/IReadmeTranslationLogic.ts";

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

@injectable()
export class ReadmeTranslationLogic implements IReadmeTranslationLogic {
  extractChangedRanges(
    unifiedDiff: string,
    englishReadmeExists: boolean,
  ): ReadmeChangedRanges {
    if (!englishReadmeExists) {
      return { ranges: [], deletedAt: [], fullTranslation: true };
    }
    const ranges: ReadmeLineRange[] = [];
    const deletedAt: number[] = [];
    for (const line of String(unifiedDiff ?? "").split(/\r?\n/)) {
      const m = HUNK_HEADER.exec(line);
      if (!m) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      if (count === 0) deletedAt.push(start);
      else ranges.push({ start, end: start + count - 1 });
    }
    ranges.sort((a, b) => a.start - b.start);
    deletedAt.sort((a, b) => a - b);
    return { ranges, deletedAt, fullTranslation: false };
  }
}
