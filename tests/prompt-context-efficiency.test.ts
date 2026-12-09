import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = join(import.meta.dirname, "..");

describe("Prompt context-efficiency guidance (#383)", () => {
  for (const file of ["implementer.md", "pr-reviser.md"]) {
    it(`prompts/${file} instructs starting from pre-investigated files and avoiding broad exploration`, () => {
      const content = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(content.includes("事前調査"), file);
      assert.ok(content.includes("優先して確認"), file);
      assert.ok(content.includes("リポジトリ全体の広い探索を避け"), file);
    });

    it(`prompts/${file} instructs single-test iteration, log output restraint, and final full quality gates`, () => {
      const content = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(content.includes("テストファイル単体"), file);
      assert.ok(content.includes("必要な範囲だけ出力を参照"), file);
      assert.ok(content.includes("最後の確認"), file);
      for (const placeholder of [
        "{{CMD_LINT}}",
        "{{CMD_TYPECHECK}}",
        "{{CMD_BUILD}}",
        "{{CMD_TEST}}",
      ]) {
        assert.ok(
          content.includes(placeholder),
          `${file} missing ${placeholder}`,
        );
      }
    });
  }
});
