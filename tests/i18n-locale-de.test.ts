import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  deMessages,
  enMessages,
  getMessages,
  resolveLocale,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";

const DE_DIR = resolve(import.meta.dirname, "..", "templates", "locales", "de");

describe("ドイツ語（de）のメッセージカタログ", () => {
  it("getMessages('de') が de カタログを返し、別名からも解決できる", () => {
    assert.equal(getMessages("de"), deMessages);
    for (const alias of ["German", "Deutsch", "de-DE"])
      assert.equal(getMessages(resolveLocale(alias)), deMessages, alias);
  });

  it("none / noBody が en と異なるドイツ語の訳文である", () => {
    assert.equal(deMessages.none, "(keine)");
    assert.equal(deMessages.noBody, "(kein Inhalt)");
    assert.notEqual(deMessages.none, enMessages.none);
    assert.notEqual(deMessages.noBody, enMessages.noBody);
  });

  it("decomposedSubIssuesHeading が ## Aufgeteilte Sub-Issues で始まる", () => {
    assert.ok(
      deMessages.decomposedSubIssuesHeading.startsWith(
        "## Aufgeteilte Sub-Issues",
      ),
    );
  });
});

describe("ドイツ語（de）のテンプレート", () => {
  it("内蔵テンプレート 4 種と手動仕様書テンプレートが存在する", () => {
    for (const rel of [
      "github/issue/spec-body.md",
      "github/issue/review-gate-comment.md",
      "github/pull-request/body.md",
      "github/pull-request/project-body.md",
      "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ])
      assert.ok(existsSync(resolve(DE_DIR, rel)), rel);
  });

  it("renderLocalizedMarkdownTemplate が de の spec-body を返す", () => {
    const r = new TemplateRenderer(),
      spec = "github/issue/spec-body.md",
      de = r.renderLocalizedMarkdownTemplate(spec, "de");
    assert.ok(de.includes("## 1. Überblick"));
    assert.notEqual(de, r.renderLocalizedMarkdownTemplate(spec, "en"));
  });

  it("extractOverview(body, 1500, 'de') が de テンプレートの概要セクションを抽出する", () => {
    const body = new TemplateRenderer().renderLocalizedMarkdownTemplate(
      "github/issue/spec-body.md",
      "de",
      {
        AUTHOR_NOTES_BLOCK: "",
        HUMAN_DECISION_BANNER: "",
        IMPACT: "Low",
        SEVERITY: "Low",
        AI_LABEL: "AI",
        OVERVIEW_SECTION: "Deutsche Zusammenfassung.",
        INVESTIGATION_SECTION: "-",
        ACCEPTANCE_CRITERIA_SECTION: "-",
        TEST_PLAN_SECTION: "-",
        RISK_RATIONALE_SECTION: "-",
      },
    );
    assert.equal(
      extractOverview(body, 1500, "de"),
      "Deutsche Zusammenfassung.",
    );
    assert.equal(extractOverview("", 1500, "de"), deMessages.noOverview);
  });
});
