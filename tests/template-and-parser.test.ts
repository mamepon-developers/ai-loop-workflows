import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractJsonFromModelOutput } from "../src/core/claude-runner.ts";
import { formatGitHubNoreplyIdentity } from "../src/core/github-client.ts";
import {
  renderMarkdownTemplate,
  renderPrompt,
  renderTemplateString,
  upsertPullRequestSection,
} from "../src/core/template-engine.ts";
import { hasSpecMarker } from "../src/policies/risk-policy.ts";

describe("template-engine & claude JSON parser", () => {
  it("renders placeholders safely without recursive expansion or $-pattern bugs", () => {
    const out = renderTemplateString("Title: {{TITLE}}\nDiff: {{DIFF}}", {
      TITLE: "Fix `foo` & {{DIFF}}",
      DIFF: "+ const price = '$&100';",
    });
    assert.equal(
      out,
      "Title: Fix `foo` & {{DIFF}}\nDiff: + const price = '$&100';",
    );
  });

  it("loads and renders prompt and markdown template files", () => {
    const specPrompt = renderPrompt("spec-writer.md", {
      ISSUE_TITLE: "Add health metadata",
      ISSUE_NOTES: "None",
      REPO_CONFIG_JSON: "{}",
    });
    assert.ok(specPrompt.includes("Add health metadata"));

    const specBody = renderMarkdownTemplate("github/issue/spec-body.md", {
      AUTHOR_NOTES_BLOCK: "",
      HUMAN_DECISION_BANNER: "",
      AI_LABEL: "AI",
      IMPACT: "Low",
      SEVERITY: "Low",
      SPEC_MARKDOWN: "## Spec",
    });
    assert.ok(specBody.includes("status:ready"));

    const prBody = renderMarkdownTemplate("github/pull-request/body.md", {
      ISSUE_NUMBER: 99,
    });
    assert.ok(prBody.includes("Refs #99"));

    const gateComment = renderMarkdownTemplate(
      "github/pull-request/review-gate-comment.md",
      {
        VERDICT_HEADER: "Header",
        CHANGED_FILES_COUNT: 1,
        TOTAL_LINES_CHANGED: 10,
        HARD_GUARDRAIL_PASSED: true,
        AI_IMPACT: "Low",
        AI_SEVERITY: "Low",
        SPEC_ALIGNED: true,
        AI_REASON: "OK",
        VIOLATIONS_SECTION: "",
        NEXT_STEP_GUIDE: "Approve",
      },
    );
    assert.ok(gateComment.includes("Header"));
  });

  it("extracts JSON from Claude CLI envelope and fenced markdown responses", () => {
    const envelope = JSON.stringify({
      type: "result",
      result: '```json\n{"impact":"Low","severity":"Low"}\n```',
    });
    assert.deepEqual(extractJsonFromModelOutput(envelope), {
      impact: "Low",
      severity: "Low",
    });

    const noisy =
      'Here is the analysis:\n{"title":" utility-service の単体テスト追加 "}\nThanks!';
    assert.equal(
      extractJsonFromModelOutput<{ title: string }>(noisy).title.trim(),
      "utility-service の単体テスト追加",
    );
  });

  it("prepends and updates the Pull Request section at the top of an Issue body idempotently", () => {
    const specBody =
      "<!-- ai-spec-generated -->\n## 1. 概要・目的\nテスト仕様です。";
    const first = upsertPullRequestSection(
      specBody,
      "https://github.com/owner/repo/pull/44",
    );

    assert.ok(
      first.startsWith(
        "<!-- ai-pr-link-start -->\n## Pull Request\n- https://github.com/owner/repo/pull/44\n<!-- ai-pr-link-end -->\n\n<!-- ai-spec-generated -->",
      ),
    );
    assert.equal(hasSpecMarker(first), true);

    const second = upsertPullRequestSection(
      first,
      "https://github.com/owner/repo/pull/45",
    );
    assert.equal(second.includes("/pull/44"), false);
    assert.equal(second.includes("/pull/45"), true);
    assert.equal((second.match(/## Pull Request/g) ?? []).length, 1);
    assert.equal(hasSpecMarker(second), true);
  });

  it("formats GitHub noreply commit identities for GitHub App bots and users", () => {
    assert.deepEqual(
      formatGitHubNoreplyIdentity({
        id: 364609741,
        login: "magigyagu-ai-loop[bot]",
      }),
      {
        name: "magigyagu-ai-loop[bot]",
        email: "364609741+magigyagu-ai-loop[bot]@users.noreply.github.com",
      },
    );
    assert.deepEqual(
      formatGitHubNoreplyIdentity({ login: "magigyagu-ai-loop[bot]" }),
      {
        name: "magigyagu-ai-loop[bot]",
        email: "magigyagu-ai-loop[bot]@users.noreply.github.com",
      },
    );
  });
});
