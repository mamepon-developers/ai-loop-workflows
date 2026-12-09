import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  enMessages,
  getMessages,
  resolveLocale,
  zhCNMessages,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";

const ZH_DIR = resolve(
  import.meta.dirname,
  "..",
  "templates",
  "locales",
  "zh-CN",
);

describe("簡体字中国語（zh-CN）のロケール", () => {
  it("カタログが登録され、en と異なる簡体字の訳文を返す", () => {
    const zh = getMessages("zh-CN");
    assert.equal(zh, zhCNMessages);
    assert.notEqual(zh, enMessages);
    assert.equal(zh.none, "（无）");
    assert.equal(zh.noBody, "（无正文）");
    assert.notEqual(zh.none, enMessages.none);
    assert.notEqual(zh.noBody, enMessages.noBody);
    assert.ok(zh.decomposedSubIssuesHeading.startsWith("## 已拆分的子 Issue"));
    for (const alias of ["Chinese", "zh-Hans"])
      assert.equal(getMessages(resolveLocale(alias)), zhCNMessages, alias);
  });

  it("テンプレート一式が存在し、spec-body を簡体字で描画する", () => {
    for (const rel of [
      "github/issue/spec-body.md",
      "github/issue/review-gate-comment.md",
      "github/pull-request/body.md",
      "github/pull-request/project-body.md",
      "caller-repo/.github/ISSUE_TEMPLATE/task-spec.md",
    ])
      assert.ok(existsSync(join(ZH_DIR, rel)), rel);
    const r = new TemplateRenderer(),
      spec = "github/issue/spec-body.md",
      md = r.renderLocalizedMarkdownTemplate(spec, "zh-CN", {
        OVERVIEW_SECTION: "概述正文。",
      });
    assert.ok(md.split("\n").includes("## 1. 概述"));
    assert.notEqual(md, r.renderLocalizedMarkdownTemplate(spec, "en"));
    assert.equal(extractOverview(md, 1500, "zh-CN"), "概述正文。");
  });
});
