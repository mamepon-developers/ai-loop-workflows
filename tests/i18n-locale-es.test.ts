import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  enMessages,
  esMessages,
  getMessages,
  resolveLocale,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";

const ES_DIR = resolve(import.meta.dirname, "..", "templates", "locales", "es");

describe("スペイン語（es）のメッセージカタログとテンプレート (#346)", () => {
  it("getMessages('es') が es カタログを返し、en と異なる訳文を持つ", () => {
    assert.equal(getMessages("es"), esMessages);
    assert.notEqual(esMessages.none, enMessages.none);
    assert.notEqual(esMessages.noBody, enMessages.noBody);
    assert.ok(
      esMessages.decomposedSubIssuesHeading.startsWith(
        "## Sub-issues desglosados",
      ),
    );
    assert.deepEqual(
      Object.keys(esMessages).sort(),
      Object.keys(enMessages).sort(),
    );
  });

  it("Spanish / Español / es-MX の指定で es カタログが選ばれる", () => {
    for (const lang of ["Spanish", "Español", "es-MX"]) {
      assert.equal(getMessages(resolveLocale(undefined, lang)), esMessages);
    }
  });

  it("es テンプレート 5 種が存在する", () => {
    for (const rel of [
      "github/issue/spec-body.md",
      "github/issue/review-gate-comment.md",
      "github/pull-request/body.md",
      "github/pull-request/project-body.md",
      "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ]) {
      assert.ok(existsSync(join(ES_DIR, rel)), rel);
    }
  });

  it("renderLocalizedMarkdownTemplate がスペイン語の spec-body を返す", () => {
    const r = new TemplateRenderer(),
      es = r.renderLocalizedMarkdownTemplate(
        "github/issue/spec-body.md",
        "es",
        {
          OVERVIEW_SECTION: "Texto de resumen",
        },
      );
    assert.ok(es.includes("## 1. Resumen\nTexto de resumen"));
    assert.notEqual(
      es,
      r.renderLocalizedMarkdownTemplate("github/issue/spec-body.md", "en", {
        OVERVIEW_SECTION: "Texto de resumen",
      }),
    );
  });

  it("extractOverview が es の概要見出しを検出する", () => {
    const body =
      "<!-- ai-spec-generated -->\n| a | b |\n| :-: | :-: |\n\n## 1. Resumen\nObjetivo del proyecto.\n\n## 2. Investigación y archivos candidatos\nx";
    assert.equal(extractOverview(body, 1500, "es"), "Objetivo del proyecto.");
    assert.equal(extractOverview("", 1500, "es"), esMessages.noOverview);
  });
});
