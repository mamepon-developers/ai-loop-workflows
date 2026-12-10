import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { AiLoopConfigDto } from "../core/entities/dto/index.ts";
import type { IShellExecutor } from "../core/entities/utility/index.ts";
import { TranslateReadmeHandler } from "../src/handler/implement/TranslateReadmeHandler.ts";
import { ReadmeTranslationLogic } from "../src/logic/implement/ReadmeTranslationLogic.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";

const config = { anthropic: {}, language: "Japanese" } as AiLoopConfigDto;
const LINK = "[English](README.en.md)";
const TRANSLATED_LINK = "[日本語](README.md)";
const SRC = `${LINK}\n\n# 見出し\n\n本文\n`;

const setup = (opts: { en?: string; diff?: string; output?: string }) => {
  const dir = mkdtempSync(join(tmpdir(), "tr-test-"));
  const ja = join(dir, "README.md");
  const en = join(dir, "README.en.md");
  writeFileSync(ja, SRC);
  if (opts.en !== undefined) writeFileSync(en, opts.en);
  let agentCalls = 0;
  const claude = {
    extractJson: () => ({}),
    runJson: async () => ({}),
    runAgent: async (req: { variables?: Record<string, string> }) => {
      agentCalls++;
      if (opts.output !== undefined)
        writeFileSync(String(req.variables?.OUTPUT_PATH), opts.output);
    },
  } as unknown as IClaudeRepository;
  const shell = { capture: () => opts.diff ?? "" } as unknown as IShellExecutor;
  const handler = new TranslateReadmeHandler(
    new ReadmeTranslationLogic(),
    claude,
    shell,
  );
  const ctx = {
    config,
    beforeSha: "abcdef1",
    headSha: "abcdef2",
    readmePath: ja,
    englishReadmePath: en,
  };
  return { handler, ctx, en, calls: () => agentCalls };
};

describe("TranslateReadmeHandler (#414)", () => {
  it("差分がない場合は Claude を呼ばず README.en.md を変更しない", async () => {
    const s = setup({ en: "EN\n", diff: "" });
    const r = await s.handler.handle(s.ctx);
    assert.ok(r.success);
    assert.equal(s.calls(), 0);
    assert.equal(readFileSync(s.en, "utf8"), "EN\n");
  });

  it("差分ありで翻訳が検証を通れば README.en.md を更新する", async () => {
    const out = `${TRANSLATED_LINK}\n\n# Heading\n\nBody\n`;
    const s = setup({
      en: `${TRANSLATED_LINK}\n\n# Heading\n\nOld\n`,
      diff: "@@ -5 +5 @@\n-旧\n+本文\n",
      output: out,
    });
    const r = await s.handler.handle(s.ctx);
    assert.ok(r.success);
    assert.equal(readFileSync(s.en, "utf8"), out);
  });

  it("README.en.md が無い場合は全文翻訳モードで動作する", async () => {
    const out = `${TRANSLATED_LINK}\n\n# Heading\n\nBody\n`;
    const s = setup({ output: out });
    const r = await s.handler.handle(s.ctx);
    assert.ok(r.success);
    assert.equal(r.success && r.data?.fullTranslation, true);
    assert.equal(readFileSync(s.en, "utf8"), out);
  });

  it("検証失敗時は README.en.md を書き換えずエラー終了する", async () => {
    const s = setup({
      en: "EN\n",
      diff: "@@ -5 +5 @@\n-旧\n+本文\n",
      output: "# Heading\n",
    });
    const r = await s.handler.handle(s.ctx);
    assert.equal(r.success, false);
    assert.equal(readFileSync(s.en, "utf8"), "EN\n");
  });
});
