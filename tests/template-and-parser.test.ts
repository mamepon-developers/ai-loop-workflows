import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractJsonFromModelOutput } from "../src/core/claude-runner.ts";
import {
  renderMarkdownTemplate,
  renderPrompt,
  renderTemplateString,
} from "../src/core/template-engine.ts";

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

    const prBody = renderMarkdownTemplate("pr-body.md", { ISSUE_NUMBER: 99 });
    assert.ok(prBody.includes("Closes #99"));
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
});
