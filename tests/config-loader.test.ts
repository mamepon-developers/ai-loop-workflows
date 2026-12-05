import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_CONFIG,
  loadRepoConfig,
  normalizeConfig,
  normalizeOutputLanguage,
  parseConfigJson,
} from "../src/core/config-loader.ts";
import { DEFAULT_OUTPUT_LANGUAGE } from "../src/core/constants.ts";

function withTempConfig(content: string, fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "ai-loop-config-"));
  try {
    const path = join(dir, "ai-loop.config.json");
    writeFileSync(path, content, "utf8");
    fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function captureError(fn: () => unknown): Error {
  try {
    fn();
  } catch (error: unknown) {
    assert.ok(error instanceof Error);
    return error;
  }
  assert.fail("expected function to throw");
}

describe("parseConfigJson", () => {
  it("returns the parsed object for valid JSON", () => {
    const parsed = parseConfigJson('{ "aiLabel": "MyAI" }', "cfg.json");
    assert.deepEqual(parsed, { aiLabel: "MyAI" });
  });

  it("wraps syntax errors with the source path and original message", () => {
    const text = '{ "aiLabel": "AI", }';
    let original: unknown;
    try {
      JSON.parse(text);
    } catch (error: unknown) {
      original = error;
    }
    assert.ok(original instanceof SyntaxError);

    const error = captureError(() => parseConfigJson(text, "some/cfg.json"));
    assert.ok(error.message.includes("some/cfg.json"));
    assert.ok(error.message.includes(original.message));
    assert.ok(error.cause instanceof SyntaxError);
  });

  it("rejects non-object roots with the source path", () => {
    for (const text of ["null", "[]", "42", '"str"', "true"]) {
      const error = captureError(() => parseConfigJson(text, "x/cfg.json"));
      assert.ok(!(error instanceof TypeError));
      assert.ok(error.message.includes("x/cfg.json"));
      assert.ok(error.message.includes("root must be a JSON object"));
    }
  });
});

describe("loadRepoConfig", () => {
  it("throws an error containing the path and SyntaxError message for malformed JSON", () => {
    withTempConfig('{ "aiLabel": "AI", }', (path) => {
      const error = captureError(() => loadRepoConfig(path));
      assert.ok(error.message.includes(path));
      assert.ok(error.cause instanceof SyntaxError);
      assert.ok(error.message.includes(error.cause.message));
    });
  });

  it("throws a path-bearing error (not TypeError) when the root is null", () => {
    withTempConfig("null", (path) => {
      const error = captureError(() => loadRepoConfig(path));
      assert.ok(!(error instanceof TypeError));
      assert.ok(error.message.includes(path));
      assert.ok(error.message.includes("root must be a JSON object"));
    });
  });

  it("throws a path-bearing error when the root is an array", () => {
    withTempConfig("[]", (path) => {
      const error = captureError(() => loadRepoConfig(path));
      assert.ok(error.message.includes(path));
      assert.ok(error.message.includes("root must be a JSON object"));
    });
  });

  it("merges a valid config with defaults", () => {
    withTempConfig(
      '{ "aiLabel": "MyAI", "guardrails": { "maxChangedFiles": 5 } }',
      (path) => {
        const config = loadRepoConfig(path);
        assert.equal(config.aiLabel, "MyAI");
        assert.equal(config.guardrails.maxChangedFiles, 5);
        assert.equal(
          config.guardrails.maxChangedLines,
          DEFAULT_CONFIG.guardrails.maxChangedLines,
        );
      },
    );
  });

  it("returns defaults for a missing path or empty string", () => {
    const dir = mkdtempSync(join(tmpdir(), "ai-loop-config-"));
    try {
      const missing = join(dir, "does-not-exist.json");
      assert.deepEqual(loadRepoConfig(missing), normalizeConfig({}));
      assert.deepEqual(loadRepoConfig(""), normalizeConfig({}));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("normalizeOutputLanguage", () => {
  it("returns the default language when undefined", () => {
    assert.equal(normalizeOutputLanguage(undefined), "Japanese");
    assert.equal(normalizeOutputLanguage(), "Japanese");
  });

  it("returns the given language string", () => {
    assert.equal(normalizeOutputLanguage("English"), "English");
  });

  it("trims surrounding whitespace", () => {
    assert.equal(normalizeOutputLanguage("  English  "), "English");
  });

  it("falls back to the default for empty, blank, or non-string values", () => {
    assert.equal(normalizeOutputLanguage(""), "Japanese");
    assert.equal(normalizeOutputLanguage("   "), "Japanese");
    assert.equal(normalizeOutputLanguage(123), "Japanese");
    assert.equal(normalizeOutputLanguage(null), "Japanese");
  });
});

describe("normalizeConfig language", () => {
  it("DEFAULT_CONFIG.language equals DEFAULT_OUTPUT_LANGUAGE", () => {
    assert.equal(DEFAULT_OUTPUT_LANGUAGE, "Japanese");
    assert.equal(DEFAULT_CONFIG.language, DEFAULT_OUTPUT_LANGUAGE);
  });

  it("defaults to Japanese when language is omitted", () => {
    assert.equal(normalizeConfig({}).language, "Japanese");
  });

  it("keeps a configured language", () => {
    assert.equal(normalizeConfig({ language: "English" }).language, "English");
  });

  it("trims surrounding whitespace", () => {
    assert.equal(
      normalizeConfig({ language: "  English  " }).language,
      "English",
    );
  });

  it("falls back to Japanese for empty or blank strings", () => {
    assert.equal(normalizeConfig({ language: "" }).language, "Japanese");
    assert.equal(normalizeConfig({ language: "   " }).language, "Japanese");
  });

  it("falls back to Japanese for non-string values", () => {
    assert.equal(
      normalizeConfig({ language: 123 as unknown as string }).language,
      "Japanese",
    );
  });
});
