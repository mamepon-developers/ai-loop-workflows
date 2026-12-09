import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  isSupportedLocale,
  SECTION_HEADINGS,
} from "../core/entities/i18n/index.ts";

const LOCALES_DIR = resolve(import.meta.dirname, "..", "templates", "locales");
const TASK_SPEC = "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md";
const read = (...p: string[]) => readFileSync(join(LOCALES_DIR, ...p), "utf8");
const all = (md: string, re: RegExp) => [...md.matchAll(re)].map((m) => m[1]);
const collectFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? collectFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
/** en 以外のロケール（この時点で存在しなくても通る）。 */
const otherLocales = readdirSync(LOCALES_DIR, { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name !== "en")
  .map((e) => e.name);

describe("templates/locales/* と en 版の構造一致", () => {
  it("github テンプレートのプレースホルダと HTML マーカーが en と一致し、spec-body が概要見出しを持つ", () => {
    for (const locale of otherLocales) {
      const dir = join(LOCALES_DIR, locale, "github");
      for (const file of existsSync(dir) ? collectFiles(dir) : []) {
        const rel = relative(dir, file),
          md = readFileSync(file, "utf8"),
          en = read("en", "github", rel);
        const placeholders = (s: string) =>
          [...new Set(all(s, /\{\{([^{}]+)\}\}/g))].sort();
        const comments = (s: string) => all(s, /(<!--[\s\S]*?-->)/g);
        assert.deepEqual(
          placeholders(md),
          placeholders(en),
          `${locale}/${rel}`,
        );
        assert.deepEqual(comments(md), comments(en), `${locale}/${rel}`);
      }
      if (existsSync(join(dir, "issue", "spec-body.md"))) {
        assert.ok(isSupportedLocale(locale), locale);
        const heading = `## 1. ${SECTION_HEADINGS[locale].overview}`;
        assert.ok(
          read(locale, "github", "issue", "spec-body.md")
            .split(/\r?\n/)
            .some((l) => l.trim() === heading),
          `${locale}: ${heading}`,
        );
      }
    }
  });

  it("task-spec.md が en 版と同じフロントマターキー・マーカー・5 つの番号付き見出しを持つ", () => {
    const shape = (md: string) => ({
      keys: all(
        md.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "",
        /^([A-Za-z0-9_-]+):/gm,
      ),
      // 説明文のコメントは翻訳されるため、機械判定用マーカー（例: ai-spec-generated）のみ比較する
      markers: all(md, /<!--\s*([a-z0-9][a-z0-9:_-]*)\s*-->/g),
      headings: all(md, /^##\s+(\d+)\.\s+\S/gm),
    });
    const en = shape(read("en", TASK_SPEC));
    assert.deepEqual(en.headings, ["1", "2", "3", "4", "5"]);
    for (const locale of otherLocales) {
      if (existsSync(join(LOCALES_DIR, locale, TASK_SPEC)))
        assert.deepEqual(shape(read(locale, TASK_SPEC)), en, locale);
    }
  });
});
