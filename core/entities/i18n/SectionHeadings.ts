import type { SupportedLocale } from "./Locale.ts";

/** Issue 本文から概要・分割済み子 Issue を検出するための、ロケール別の見出し語。 */
export type SectionHeadingSet = {
  readonly overview: string;
  readonly decomposedSubIssues: string;
};

/** 9 ロケールの見出し語。テンプレート（`## 1. <overview>`）とカタログ（`## <decomposedSubIssues>`）はこの訳語に揃える。 */
export const SECTION_HEADINGS: Readonly<
  Record<SupportedLocale, SectionHeadingSet>
> = {
  ja: { overview: "概要", decomposedSubIssues: "分割された子 Issue" },
  en: { overview: "Overview", decomposedSubIssues: "Decomposed Sub-issues" },
  "zh-CN": { overview: "概述", decomposedSubIssues: "已拆分的子 Issue" },
  "zh-TW": { overview: "概述", decomposedSubIssues: "已拆分的子 Issue" },
  es: { overview: "Resumen", decomposedSubIssues: "Sub-issues desglosados" },
  fr: { overview: "Aperçu", decomposedSubIssues: "Sous-issues décomposées" },
  de: { overview: "Überblick", decomposedSubIssues: "Aufgeteilte Sub-Issues" },
  ko: { overview: "개요", decomposedSubIssues: "분할된 하위 Issue" },
  pt: {
    overview: "Visão geral",
    decomposedSubIssues: "Sub-issues decompostas",
  },
};
