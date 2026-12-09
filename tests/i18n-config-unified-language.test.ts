import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { SUPPORTED_LOCALES } from "../core/entities/i18n/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const ROOT = resolve(import.meta.dirname, "..");
const configLogic = createContainer({}).get<IConfigLogic>(DI_TYPES.ConfigLogic);

describe("統合キー language の正規化", () => {
  it("language のロケールコードから locale と自然言語名を導出する", () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ["ja", "ja", "Japanese"],
      ["en", "en", "English"],
      ["zh-CN", "zh-CN", "Simplified Chinese"],
      ["zh-TW", "zh-TW", "Traditional Chinese"],
      ["es", "es", "Spanish"],
      ["fr", "fr", "French"],
      ["de", "de", "German"],
      ["ko", "ko", "Korean"],
      ["pt", "pt", "Portuguese"],
    ];
    for (const [input, locale, language] of cases) {
      const normalized = configLogic.normalizeConfig({ language: input });
      assert.equal(normalized.locale, locale, `locale for ${input}`);
      assert.equal(normalized.language, language, `language for ${input}`);
    }
  });

  it("別名（大文字小文字・地域付きコード・自然言語名）も正規ロケールへ解決する", () => {
    const zhHant = configLogic.normalizeConfig({ language: " zh_hant " });
    assert.equal(zhHant.locale, "zh-TW");
    assert.equal(zhHant.language, "Traditional Chinese");
    const ptBr = configLogic.normalizeConfig({ language: "pt-BR" });
    assert.equal(ptBr.locale, "pt");
    assert.equal(ptBr.language, "Portuguese");
    const nihongo = configLogic.normalizeConfig({ language: "日本語" });
    assert.equal(nihongo.locale, "ja");
    assert.equal(nihongo.language, "Japanese");
  });

  it("language・locale を省略した場合は Japanese / ja を既定値とする", () => {
    for (const raw of [{}, { language: "" }, { language: "   " }]) {
      const normalized = configLogic.normalizeConfig(raw);
      assert.equal(normalized.language, "Japanese");
      assert.equal(normalized.locale, "ja");
    }
  });

  it("有効な旧キー locale を優先し、不正な locale は無視する", () => {
    const legacy = configLogic.normalizeConfig({
      language: "Japanese",
      locale: "en",
    });
    assert.equal(legacy.locale, "en");
    assert.equal(legacy.language, "Japanese");
    const invalid = configLogic.normalizeConfig({
      language: "ko",
      locale: "xx-invalid",
    });
    assert.equal(invalid.locale, "ko");
    assert.equal(invalid.language, "Korean");
  });

  it("自由記述の言語名は原文のまま保持し、表示ロケールは en にする", () => {
    const italian = configLogic.normalizeConfig({ language: "  Italian  " });
    assert.equal(italian.language, "Italian");
    assert.equal(italian.locale, "en");
    assert.equal(configLogic.normalizeOutputLanguage("Italian"), "Italian");
  });
});

describe("スターター設定と README の統合キー記載", () => {
  it("スターター設定は language: ja のみを持ち locale キーを持たない", () => {
    const parsed = configLogic.parseConfigJson(
      readFileSync(
        join(
          ROOT,
          "templates",
          "caller-repo",
          ".github",
          "ai-loop.config.json",
        ),
        "utf8",
      ),
      "caller-repo config",
    );
    assert.equal(parsed.language, "ja");
    assert.ok(!("locale" in parsed));
  });

  it("README に統合キー・9 ロケール・代替順・locale 非推奨の記載がある", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const expected of [
      '"language": "ja"',
      "統合キー",
      "指定ロケール → en → ja",
      "非推奨",
      '"locale": "ja"',
      "Italian",
      ...SUPPORTED_LOCALES.map((locale) => `\`${locale}\``),
    ]) {
      assert.ok(readme.includes(expected), `README should include ${expected}`);
    }
  });

  it("caller-repo の CLAUDE.md が統合キー language と 9 ロケールを説明している", () => {
    const claudeMd = readFileSync(
      join(ROOT, "templates", "caller-repo", "CLAUDE.md"),
      "utf8",
    );
    assert.ok(claudeMd.includes("統合キー `language`"));
    for (const locale of SUPPORTED_LOCALES) {
      assert.ok(
        claudeMd.includes(`\`${locale}\``),
        `CLAUDE.md should include ${locale}`,
      );
    }
  });
});
