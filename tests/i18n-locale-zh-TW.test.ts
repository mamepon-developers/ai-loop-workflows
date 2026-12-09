import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  enMessages,
  getMessages,
  resolveLocale,
  SECTION_HEADINGS,
  zhTWMessages,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";

const ZH_TW_DIR = resolve(
  import.meta.dirname,
  "..",
  "templates",
  "locales",
  "zh-TW",
);

describe("zh-TW（繁体字中国語）のメッセージカタログ", () => {
  it('getMessages("zh-TW") が登録済みの繁体字カタログを返し、en と異なる訳文を持つ', () => {
    const m = getMessages("zh-TW");
    assert.equal(m, zhTWMessages);
    assert.notEqual(m.none, enMessages.none);
    assert.notEqual(m.noBody, enMessages.noBody);
    assert.equal(m.none, "（無）");
    assert.equal(m.noBody, "（無內文）");
  });

  it("別名（zh-Hant / Traditional Chinese / 繁體中文）でも zh-TW カタログに解決される", () => {
    for (const alias of ["zh-Hant", "Traditional Chinese", "繁體中文"]) {
      assert.equal(getMessages(resolveLocale(alias)), zhTWMessages, alias);
    }
  });

  it("decomposedSubIssuesHeading が見出し語定数に揃っている", () => {
    assert.ok(
      zhTWMessages.decomposedSubIssuesHeading.startsWith("## 已拆分的子 Issue"),
    );
    assert.equal(
      zhTWMessages.decomposedSubIssuesHeading,
      `## ${SECTION_HEADINGS["zh-TW"].decomposedSubIssues}`,
    );
  });
});

describe("zh-TW のテンプレート", () => {
  it("内蔵テンプレート 4 種と手動仕様書テンプレートが存在する", () => {
    for (const rel of [
      "github/issue/spec-body.md",
      "github/issue/review-gate-comment.md",
      "github/pull-request/body.md",
      "github/pull-request/project-body.md",
      "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ]) {
      assert.ok(existsSync(resolve(ZH_TW_DIR, rel)), rel);
    }
  });

  it("renderLocalizedMarkdownTemplate が繁体字の spec-body を返す", () => {
    const r = new TemplateRenderer(),
      md = r.renderLocalizedMarkdownTemplate(
        "github/issue/spec-body.md",
        "zh-TW",
      );
    assert.ok(md.split(/\r?\n/).some((l) => l.trim() === "## 1. 概述"));
    assert.notEqual(
      md,
      r.renderLocalizedMarkdownTemplate("github/issue/spec-body.md", "en"),
    );
  });
});

describe("zh-TW の extractOverview 見出し検出", () => {
  it("「## 1. 概述」セクションを抽出する", () => {
    const body =
      "<!-- ai-spec-generated -->\n| a | b |\n| :-: | :-: |\n\n## 1. 概述\n繁體中文的概述內容。\n\n## 2. 事前調查結果與候選變更檔案\n- x";
    assert.equal(extractOverview(body, 1500, "zh-TW"), "繁體中文的概述內容。");
  });

  it("概要見出しがなければ「## 已拆分的子 Issue」より前を抽出し、空なら繁体字の既定文を返す", () => {
    assert.equal(
      extractOverview("前言。\n---\n## 已拆分的子 Issue\n- #1", 1500, "zh-TW"),
      "前言。",
    );
    assert.equal(extractOverview("", 1500, "zh-TW"), zhTWMessages.noOverview);
  });
});
