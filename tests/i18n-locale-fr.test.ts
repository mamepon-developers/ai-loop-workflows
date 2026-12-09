import "reflect-metadata";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  enMessages,
  frMessages,
  getMessages,
  resolveLocale,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";

const FR_DIR = resolve(import.meta.dirname, "..", "templates", "locales", "fr");

describe("フランス語（fr）ロケール", () => {
  it("getMessages('fr') が fr カタログを返し、en と異なる訳文を持つ", () => {
    assert.equal(getMessages("fr"), frMessages);
    assert.equal(getMessages(resolveLocale("Français")), frMessages);
    assert.equal(getMessages(resolveLocale("fr-CA")), frMessages);
    assert.notEqual(frMessages.none, enMessages.none);
    assert.notEqual(frMessages.noBody, enMessages.noBody);
    assert.equal(frMessages.none, "(aucun)");
    assert.ok(
      frMessages.decomposedSubIssuesHeading.startsWith(
        "## Sous-issues décomposées",
      ),
    );
  });

  it("fr テンプレート一式が存在し、spec-body をフランス語で描画する", () => {
    for (const rel of [
      "github/issue/spec-body.md",
      "github/issue/review-gate-comment.md",
      "github/pull-request/body.md",
      "github/pull-request/project-body.md",
      "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ]) {
      assert.ok(existsSync(join(FR_DIR, rel)), rel);
    }
    const md = new TemplateRenderer().renderLocalizedMarkdownTemplate(
      "github/issue/spec-body.md",
      "fr",
      { OVERVIEW_SECTION: "Contenu de l'aperçu" },
    );
    assert.match(md, /^## 1\. Aperçu$/m);
    assert.match(md, /Contenu de l'aperçu/);
    assert.doesNotMatch(md, /## 1\. Overview/);
  });

  it("extractOverview が fr の概要見出しからセクションを抽出する", () => {
    const body = [
      "<!-- ai-spec-generated -->",
      "| Impact initial | Severity initiale |",
      "| :---: | :---: |",
      "",
      "## 1. Aperçu",
      "Ajouter la prise en charge du français.",
      "",
      "## 2. Investigation et fichiers candidats",
      "- `core/entities/i18n/messages/fr.ts`",
    ].join("\n");
    assert.equal(
      extractOverview(body, 1500, "fr"),
      "Ajouter la prise en charge du français.",
    );
    assert.equal(extractOverview("", 1500, "fr"), frMessages.noOverview);
  });
});
