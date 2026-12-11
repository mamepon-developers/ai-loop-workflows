import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_DISPLAY_LOCALE,
  DEFAULT_OUTPUT_LANGUAGE,
} from "../core/entities/constants/index.ts";
import {
  DISPLAY_LOCALE_VALUES,
  DisplayLocale,
  type DisplayLocaleValue,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

describe("DisplayLocale VO and ConfigLogic.resolveDisplayLocale (#307)", () => {
  const configLogic = createContainer({}).get<IConfigLogic>(
    DI_TYPES.ConfigLogic,
  );

  it("accepts only supported locales in DisplayLocale VO and throws on invalid values", () => {
    assert.deepEqual(DISPLAY_LOCALE_VALUES, [
      "ja",
      "en",
      "zh-CN",
      "zh-TW",
      "es",
      "fr",
      "de",
      "ko",
      "pt",
    ]);
    assert.equal(DEFAULT_DISPLAY_LOCALE, "ja");
    assert.equal(DisplayLocale.Ja.getValue(), "ja");
    assert.equal(DisplayLocale.En.getValue(), "en");
    assert.equal(DisplayLocale.Ja.isValid(), true);
    assert.equal(DisplayLocale.En.isValid(), true);
    assert.equal(new DisplayLocale("ja").equals(DisplayLocale.Ja), true);
    assert.equal(DisplayLocale.from("en").equals(DisplayLocale.En), true);

    for (const invalid of ["it", "JA", "", null, undefined, 123]) {
      assert.throws(
        () => new DisplayLocale(invalid as DisplayLocaleValue),
        RangeError,
      );
      assert.throws(() => DisplayLocale.from(invalid), RangeError);
    }
  });

  it("resolves Japanese variants to ja, known languages to their locales and other non-empty languages to en", () => {
    for (const jaInput of [
      "Japanese",
      "japanese",
      "ja",
      "ja-JP",
      "日本語",
      "  ja_JP  ",
    ]) {
      const resolved = configLogic.resolveDisplayLocale(jaInput);
      assert.equal(resolved.getValue(), "ja", `expected ja for ${jaInput}`);
      assert.equal(resolved.equals(DisplayLocale.Ja), true);
    }

    for (const enInput of ["English", "en", "en-US", "Italian", "Javanese"]) {
      const resolved = configLogic.resolveDisplayLocale(enInput);
      assert.equal(resolved.getValue(), "en", `expected en for ${enInput}`);
      assert.equal(resolved.equals(DisplayLocale.En), true);
    }

    for (const [input, expected] of [
      ["French", "fr"],
      ["Spanish", "es"],
    ] as const) {
      const resolved = configLogic.resolveDisplayLocale(input);
      assert.equal(
        resolved.getValue(),
        expected,
        `expected ${expected} for ${input}`,
      );
      assert.equal(resolved.equals(DisplayLocale.from(expected)), true);
    }
  });

  it("defaults omitted or empty language to Japanese / ja in resolveDisplayLocale and normalizeConfig", () => {
    assert.equal(configLogic.resolveDisplayLocale().getValue(), "ja");
    assert.equal(configLogic.resolveDisplayLocale("").getValue(), "ja");
    assert.equal(configLogic.resolveDisplayLocale("   ").getValue(), "ja");

    const omitted = configLogic.normalizeConfig({});
    assert.equal(omitted.language.getValue(), DEFAULT_OUTPUT_LANGUAGE);
    assert.equal(omitted.locale.getValue(), "ja");

    const blank = configLogic.normalizeConfig({ language: "   " });
    assert.equal(blank.language.getValue(), "Japanese");
    assert.equal(blank.locale.getValue(), "ja");

    const english = configLogic.normalizeConfig({ language: "English" });
    assert.equal(english.language.getValue(), "English");
    assert.equal(english.locale.getValue(), "en");

    const french = configLogic.normalizeConfig({ language: "French" });
    assert.equal(french.language.getValue(), "French");
    assert.equal(french.locale.getValue(), "fr");
  });
});
