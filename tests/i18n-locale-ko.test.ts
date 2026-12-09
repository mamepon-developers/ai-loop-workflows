import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { MESSAGES } from "../core/entities/constants/index.ts";
import {
  enMessages,
  getMessages,
  koMessages,
  resolveLocale,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";

const KO_DIR = resolve(import.meta.dirname, "..", "templates", "locales", "ko");

describe("韓国語（ko）のカタログとテンプレート (#349)", () => {
  it("getMessages('ko') が韓国語カタログを返し、en と異なる訳文を持つ", () => {
    assert.equal(getMessages("ko"), koMessages);
    assert.equal(MESSAGES.ko, koMessages);
    assert.equal(getMessages(resolveLocale(undefined, "한국어")), koMessages);
    assert.notEqual(koMessages.none, enMessages.none);
    assert.notEqual(koMessages.noBody, enMessages.noBody);
    assert.ok(
      koMessages.decomposedSubIssuesHeading.startsWith("## 분할된 하위 Issue"),
    );
  });

  it("ko のテンプレート 5 種が存在する", () => {
    for (const rel of [
      "github/issue/spec-body.md",
      "github/issue/review-gate-comment.md",
      "github/pull-request/body.md",
      "github/pull-request/project-body.md",
      "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ]) {
      assert.ok(existsSync(join(KO_DIR, rel)), rel);
    }
  });

  it("renderLocalizedMarkdownTemplate が韓国語の spec-body を描画する", () => {
    const r = new TemplateRenderer(),
      spec = "github/issue/spec-body.md",
      ko = r.renderLocalizedMarkdownTemplate(spec, "ko", {
        OVERVIEW_SECTION: "한국어 개요 본문",
      });
    assert.ok(ko.split("\n").some((l) => l.trim() === "## 1. 개요"));
    assert.ok(ko.includes("한국어 개요 본문"));
    assert.notEqual(ko, r.renderLocalizedMarkdownTemplate(spec, "en"));
  });

  it("extractOverview が韓国語の概要見出しを検出する", () => {
    const body = [
      "<!-- ai-spec-generated -->",
      "| 초기 Impact | 초기 Severity |",
      "| :---: | :---: |",
      "",
      "## 1. 개요",
      "개요 본문입니다.",
      "",
      "## 2. 사전 조사 결과",
      "무시됨",
    ].join("\n");
    assert.equal(extractOverview(body, 1500, "ko"), "개요 본문입니다.");
    assert.equal(extractOverview("", 1500, "ko"), koMessages.noOverview);
  });
});
