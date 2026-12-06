import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildProjectIntegrationPrVariables,
  ensureLinkedIssueReference,
  extractProjectOverview,
  formatSubIssueList,
  PROJECT_OVERVIEW_MAX_CHARS,
  renderPullRequestTitle,
} from "../src/policies/pull-request-policy.ts";
import { extractLinkedIssueNumber } from "../src/policies/risk-policy.ts";

const DEFAULT_TITLE = "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})";

describe("pull-request-policy", () => {
  describe("renderPullRequestTitle", () => {
    it("matches the current implement.ts title format with the default template", () => {
      const issueTitle = "feat(api): add health endpoint";
      const issueNumber = 72;
      const safeTitle = issueTitle.replace(/"/g, "'");
      assert.equal(
        renderPullRequestTitle(
          DEFAULT_TITLE,
          { ISSUE_NUMBER: issueNumber, ISSUE_TITLE: issueTitle },
          DEFAULT_TITLE,
        ),
        `feat: ${safeTitle} (#${issueNumber})`,
      );
    });

    it("expands branch variables", () => {
      assert.equal(
        renderPullRequestTitle(
          "[{{HEAD_BRANCH}} -> {{BASE_BRANCH}}] {{ISSUE_TITLE}} #{{ISSUE_NUMBER}}",
          {
            ISSUE_NUMBER: 5,
            ISSUE_TITLE: "Fix bug",
            HEAD_BRANCH: "ai/issue-5",
            BASE_BRANCH: "main",
          },
          DEFAULT_TITLE,
        ),
        "[ai/issue-5 -> main] Fix bug #5",
      );
    });

    it("replaces newlines/control chars with spaces and strips shell-dangerous characters", () => {
      assert.equal(
        renderPullRequestTitle(
          "  feat: {{ISSUE_TITLE}}\n(#{{ISSUE_NUMBER}})\t ",
          {
            ISSUE_NUMBER: 9,
            ISSUE_TITLE: 'say "hi" `rm -rf` $(whoami) \\ok\r\nnext\u0007end',
          },
          DEFAULT_TITLE,
        ),
        "feat: say hi rm -rf (whoami) ok next end (#9)",
      );
    });

    it("falls back to the fallback template when the result is empty", () => {
      const vars = { ISSUE_NUMBER: 3, ISSUE_TITLE: "Title" };
      assert.equal(
        renderPullRequestTitle("{{HEAD_BRANCH}}", vars, DEFAULT_TITLE),
        "feat: Title (#3)",
      );
      assert.equal(
        renderPullRequestTitle(" $`\"\\\n ", vars, DEFAULT_TITLE),
        "feat: Title (#3)",
      );
      assert.equal(
        renderPullRequestTitle("", vars, DEFAULT_TITLE),
        "feat: Title (#3)",
      );
    });
  });

  describe("ensureLinkedIssueReference", () => {
    it("returns the body unchanged when the linked Issue is already extractable", () => {
      for (const body of ["Refs #72\n\nBody", "Body\n\nCloses #72", "fixes #72"]) {
        assert.equal(ensureLinkedIssueReference(body, 72, "Refs"), body);
      }
    });

    it("prepends the reference and a blank line when missing", () => {
      const out = ensureLinkedIssueReference("## Summary\nCustom body", 72, "Refs");
      assert.equal(out, "Refs #72\n\n## Summary\nCustom body");
      assert.equal(extractLinkedIssueNumber(out), 72);
    });

    it("prepends when the body references a different Issue first", () => {
      const out = ensureLinkedIssueReference("Refs #5 related work", 72, "Closes");
      assert.equal(out, "Closes #72\n\nRefs #5 related work");
      assert.equal(extractLinkedIssueNumber(out), 72);
    });

    it("handles empty bodies", () => {
      assert.equal(ensureLinkedIssueReference("", 72, "Refs"), "Refs #72");
      assert.equal(ensureLinkedIssueReference(null, 72, "Closes"), "Closes #72");
    });
  });

  const SPEC_BODY = [
    "<!-- ai-spec-generated -->",
    "| 初期 Impact | 初期 Severity | 次のアクション（人間） |",
    "| :---: | :---: | :--- |",
    "| **Low** | **Low** | ラベルを付与してください |",
    "",
    "## 1. 概要・目的",
    "<!-- hidden note -->",
    "ブランチ命名と PR テンプレートを設定可能にする。",
    "",
    "## 2. 事前調査結果・変更対象ファイル候補",
    "- `src/foo.ts`",
  ].join("\n");

  describe("extractProjectOverview", () => {
    it("extracts the overview section from a spec-body formatted parent body", () => {
      assert.equal(
        extractProjectOverview(SPEC_BODY, 500),
        "ブランチ命名と PR テンプレートを設定可能にする。",
      );
    });

    it("supports a plain `## 概要` heading", () => {
      assert.equal(
        extractProjectOverview("intro\n\n## 概要\n本文です。\n\n## 詳細\nxxx", 500),
        "本文です。",
      );
    });

    it("falls back to the leading part of the body without HTML comments and risk table", () => {
      const body = [
        "<!-- marker -->",
        "| a | b |",
        "| --- | --- |",
        "| 1 | 2 |",
        "",
        "見出しのない本文です。",
      ].join("\n");
      const out = extractProjectOverview(body, 500);
      assert.equal(out, "見出しのない本文です。");
      assert.ok(!out.includes("<!--"));
      assert.ok(!out.includes("|"));
    });

    it("truncates long overviews with an ellipsis", () => {
      const body = `## 1. 概要・目的\n${"あ".repeat(50)}`;
      const out = extractProjectOverview(body, 10);
      assert.equal(Array.from(out).length, 10);
      assert.ok(out.endsWith("…"));
      assert.equal(out, `${"あ".repeat(9)}…`);
      assert.equal(extractProjectOverview(body, 50), "あ".repeat(50));
    });

    it("returns (概要なし) for an empty body or empty section", () => {
      assert.equal(extractProjectOverview("", 100), "(概要なし)");
      assert.equal(extractProjectOverview(null, 100), "(概要なし)");
      assert.equal(extractProjectOverview("<!-- only -->\n", 100), "(概要なし)");
      assert.equal(extractProjectOverview("## 1. 概要・目的\n\n## 2. 次", 100), "(概要なし)");
    });
  });

  describe("formatSubIssueList", () => {
    it("formats sub-Issues sorted by number ascending", () => {
      assert.equal(
        formatSubIssueList([
          { number: 74, title: "third" },
          { number: 72, title: "first" },
          { number: 73, title: "second\nline" },
        ]),
        "- #72 first\n- #73 second line\n- #74 third",
      );
    });

    it("outputs only the number when the title is missing", () => {
      assert.equal(formatSubIssueList([{ number: 9 }, { number: 3, title: "  " }]), "- #3\n- #9");
    });

    it("returns (子 Issue なし) for an empty list", () => {
      assert.equal(formatSubIssueList([]), "(子 Issue なし)");
      assert.equal(formatSubIssueList(null), "(子 Issue なし)");
    });
  });

  describe("buildProjectIntegrationPrVariables", () => {
    it("returns all variables required by project-body.md", () => {
      const vars = buildProjectIntegrationPrVariables({
        parentNumber: 71,
        parentTitle: "Project: PR 設定",
        parentBody: SPEC_BODY,
        subIssues: [
          { number: 73, title: "b" },
          { number: 72, title: "a" },
        ],
        headBranch: "ai/project-71",
        baseBranch: "main",
      });
      assert.deepEqual(vars, {
        ISSUE_NUMBER: 71,
        ISSUE_TITLE: "Project: PR 設定",
        PROJECT_OVERVIEW: "ブランチ命名と PR テンプレートを設定可能にする。",
        SUB_ISSUE_LIST: "- #72 a\n- #73 b",
        HEAD_BRANCH: "ai/project-71",
        BASE_BRANCH: "main",
      });
    });

    it("applies the default and custom overview length limit", () => {
      const body = `## 概要\n${"x".repeat(PROJECT_OVERVIEW_MAX_CHARS + 10)}`;
      const base = { parentNumber: 1, subIssues: [], headBranch: "h", baseBranch: "b" };
      const def = buildProjectIntegrationPrVariables({ ...base, parentBody: body });
      assert.equal(Array.from(def.PROJECT_OVERVIEW).length, PROJECT_OVERVIEW_MAX_CHARS);
      const custom = buildProjectIntegrationPrVariables({
        ...base,
        parentBody: body,
        overviewMaxChars: 5,
      });
      assert.equal(custom.PROJECT_OVERVIEW, "xxxx…");
      assert.equal(custom.ISSUE_TITLE, "");
    });
  });
});
