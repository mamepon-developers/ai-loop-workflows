import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = join(import.meta.dirname, "..");

describe("Prompt context-efficiency guidance (implementer.md / pr-reviser.md)", () => {
  for (const file of ["implementer.md", "pr-reviser.md"]) {
    it(`prompts/${file} instructs starting from pre-investigated files and avoiding broad repository exploration`, () => {
      const content = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(content.includes("事前調査"), file);
      assert.ok(content.includes("優先して確認"), file);
      assert.ok(content.includes("リポジトリ全体の広範な探索を避け"), file);
    });

    it(`prompts/${file} instructs running targeted single test files during iteration, restraining log output, and full quality gates at final verification`, () => {
      const content = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(content.includes("テストファイル単体"), file);
      assert.ok(content.includes("必要な範囲だけ出力を参照"), file);
      assert.ok(content.includes("最終確認"), file);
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
