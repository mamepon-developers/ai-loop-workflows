import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const README = readFileSync(
  join(import.meta.dirname, "..", "README.md"),
  "utf8",
);

function mermaidBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```mermaid\r?\n([\s\S]*?)```/g)].map(
    (m) => m[1] ?? "",
  );
}

function directorySection(markdown: string): string {
  const start = markdown.indexOf("## 5. ディレクトリ構成");
  const end = markdown.indexOf("## 6. 導入手順", start);
  assert.ok(
    start >= 0 && end > start,
    "README should contain sections 5 and 6",
  );
  return markdown.slice(start, end);
}

describe("README architecture diagrams", () => {
  it("keeps the existing mermaid diagrams in sections 1 and 2", () => {
    assert.ok(
      mermaidBlocks(README).length >= 4,
      "README should contain at least 4 mermaid blocks",
    );
  });

  it("contains a layer diagram with WorkflowRouter / di.config.ts / logic / presenter / repository in section 5", () => {
    const diagram = mermaidBlocks(directorySection(README)).find((b) =>
      /^\s*(flowchart|graph|block-beta)\b/.test(b),
    );
    assert.ok(diagram, "section 5 should contain a mermaid layer diagram");
    for (const keyword of [
      "WorkflowRouter",
      "di.config.ts",
      "stages",
      "router",
      "handler",
      "logic",
      "presenter",
      "repository",
    ]) {
      assert.ok(
        diagram.includes(keyword),
        `layer diagram should mention ${keyword}`,
      );
    }
  });

  it("omits the core block, edges to CORE, and the run(stage) label in the section 5 layer diagram", () => {
    const diagram = mermaidBlocks(directorySection(README)).find((b) =>
      /^\s*(flowchart|graph|block-beta)\b/.test(b),
    );
    assert.ok(diagram, "section 5 should contain a mermaid layer diagram");
    assert.ok(
      !diagram.includes("subgraph CORE"),
      "layer diagram should not contain the core subgraph",
    );
    assert.doesNotMatch(
      diagram,
      /--(?:>|\s+"[^"]*"\s+-->)\s*CORE\b/,
      "layer diagram should not contain edges to CORE",
    );
    assert.ok(
      !diagram.includes("run(stage)"),
      "layer diagram should not contain the run(stage) label",
    );
    assert.match(
      diagram,
      /DI\s+(?:--[^>]*-->|\.-+[^.]*\.->)\s+ROUTER\b/,
      "layer diagram should keep the DI -> ROUTER binding edge",
    );
  });

  it("contains a sequenceDiagram describing the write-spec execution flow", () => {
    const seq = mermaidBlocks(README).find((b) =>
      /^\s*sequenceDiagram\b/.test(b),
    );
    assert.ok(seq, "README should contain a mermaid sequenceDiagram");
    for (const keyword of [
      "WorkflowRouter",
      "GitHubContextLoader",
      "WriteSpecHandler",
      "loadWriteSpecContext",
      "evaluateSpecWriteEligibility",
      "runJson",
      "updateIssueBody",
      "syncIssueKanban",
      "createContainer",
    ]) {
      assert.ok(
        seq.includes(keyword),
        `sequence diagram should mention ${keyword}`,
      );
    }
  });

  it("keeps the directory tree text block in section 5", () => {
    assert.match(directorySection(README), /```text\r?\nai-loop-workflows\//);
  });
});
