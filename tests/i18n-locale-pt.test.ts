import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  enMessages,
  getMessages,
  ptMessages,
  resolveLocale,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";

const PT_DIR = resolve(import.meta.dirname, "..", "templates", "locales", "pt");

describe("ポルトガル語（pt）のカタログとテンプレート (#350)", () => {
  it('getMessages("pt") が pt カタログを返し、en と異なる訳文を持つ', () => {
    assert.equal(getMessages("pt"), ptMessages);
    assert.notEqual(ptMessages.none, enMessages.none);
    assert.notEqual(ptMessages.noBody, enMessages.noBody);
    assert.ok(
      ptMessages.decomposedSubIssuesHeading.startsWith(
        "## Sub-issues decompostas",
      ),
    );
  });

  it("Portuguese / Português / pt-BR / pt-PT が pt カタログに解決される", () => {
    for (const alias of ["Portuguese", "Português", "pt-BR", "pt-PT", "pt"]) {
      assert.equal(getMessages(resolveLocale(alias)), ptMessages, alias);
    }
  });

  it("pt の内蔵テンプレート 4 種と手動仕様書テンプレートが存在する", () => {
    for (const rel of [
      "github/issue/spec-body.md",
      "github/issue/review-gate-comment.md",
      "github/pull-request/body.md",
      "github/pull-request/project-body.md",
      "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ]) {
      assert.ok(existsSync(join(PT_DIR, rel)), rel);
    }
  });

  it("renderLocalizedMarkdownTemplate が pt の spec-body を描画する", () => {
    const md = new TemplateRenderer().renderLocalizedMarkdownTemplate(
      "github/issue/spec-body.md",
      "pt",
      { OVERVIEW_SECTION: "Resumo do teste" },
    );
    assert.match(md, /^## 1\. Visão geral$/m);
    assert.match(md, /^## 3\. Critérios de aceitação$/m);
    assert.ok(md.includes("Resumo do teste"));
  });

  it("extractOverview が pt の概要見出しからセクションを抽出する", () => {
    const body = [
      "<!-- ai-spec-generated -->",
      "| Impact inicial | Severity inicial |",
      "| :---: | :---: |",
      "",
      "## 1. Visão geral",
      "Adicionar suporte ao português.",
      "",
      "## 2. Investigação e arquivos candidatos",
      "- `core/`",
    ].join("\n");
    assert.equal(
      extractOverview(body, 1500, "pt"),
      "Adicionar suporte ao português.",
    );
  });

  it("extractOverview が概要見出しのない本文で pt の分割済み子 Issue 見出しの手前を抽出する", () => {
    const body = [
      "Objetivo do Project.",
      "",
      ptMessages.decomposedSubIssuesHeading,
      "- [ ] #1",
    ].join("\n");
    assert.equal(extractOverview(body, 1500, "pt"), "Objetivo do Project.");
  });
});
