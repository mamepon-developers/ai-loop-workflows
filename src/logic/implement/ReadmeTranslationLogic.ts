import { injectable } from "inversify";
import type {
  IReadmeTranslationLogic,
  ReadmeChangedRanges,
  ReadmeLineRange,
  ReadmeTranslationValidation,
} from "../interfaces/IReadmeTranslationLogic.ts";

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

const SWITCH_LINKS = ["[English](README.en.md)", "[日本語](README.md)"];
const FENCE_LINE = /^\s*(```|~~~)/gm;
const URL_PATTERN = /https?:\/\/[^\s)>\]"'`]+/g;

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

  validateTranslation(
    source: string,
    translated: string,
  ): ReadmeTranslationValidation {
    const src = String(source ?? "");
    const dst = String(translated ?? "");
    const errors: string[] = [];

    for (const link of SWITCH_LINKS) {
      if (src.includes(link) && !dst.includes(link)) {
        errors.push(`切り替えリンク行が欠落しています: ${link}`);
      }
    }

    const srcFences = (src.match(FENCE_LINE) ?? []).length;
    const dstFences = (dst.match(FENCE_LINE) ?? []).length;
    if (srcFences !== dstFences) {
      errors.push(
        `コードブロックのフェンス数が一致しません: 原文 ${srcFences} / 翻訳 ${dstFences}`,
      );
    }

    const dstUrls = new Set(dst.match(URL_PATTERN) ?? []);
    for (const url of new Set(src.match(URL_PATTERN) ?? [])) {
      if (!dstUrls.has(url)) errors.push(`URL が欠落しています: ${url}`);
    }

    return { ok: errors.length === 0, errors };
  }
}
