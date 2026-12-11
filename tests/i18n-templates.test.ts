import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { SPEC_GENERATED_MARKER } from "../core/entities/constants/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";

const ROOT = resolve(import.meta.dirname, "..");

const TEMPLATE_FILES = [
  "github/issue/spec-body.md",
  "github/issue/review-gate-comment.md",
  "github/pull-request/body.md",
  "github/pull-request/project-body.md",
] as const;

function extractPlaceholderSet(markdown: string): string[] {
  const vars = new Set<string>();
  for (const match of markdown.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)) {
    vars.add(match[1]);
  }
  return [...vars].sort();
}

describe("TemplateRenderer localized Markdown templates", () => {
  const renderer = new TemplateRenderer();

  it("renders English templates when locale is en", () => {
    const out = renderer.renderLocalizedMarkdownTemplate(
      "github/issue/spec-body.md",
      "en",
      {
        AUTHOR_NOTES_BLOCK: "",
        HUMAN_DECISION_BANNER: "",
        IMPACT: "Low",
        SEVERITY: "Low",
        AI_LABEL: "AI",
        OVERVIEW_SECTION: "Add i18n template support.",
        INVESTIGATION_SECTION: "- core/entities/utility/TemplateRenderer.ts",
        ACCEPTANCE_CRITERIA_SECTION: "- [ ] English template renders",
        TEST_PLAN_SECTION: "- pnpm test",
        RISK_RATIONALE_SECTION: "- Low risk additive change",
      },
    );
    assert.ok(out.includes(SPEC_GENERATED_MARKER));
    assert.ok(
      out.includes(
        "| Initial Impact | Initial Severity | Next Action (Human) |",
      ),
    );
    assert.ok(out.includes("## 1. Overview"));
    assert.ok(out.includes("Add i18n template support."));
  });

  it("falls back to Japanese templates in templates/github/** for ja or missing locale files", () => {
    const vars = {
      ISSUE_NUMBER: 298,
      BASE_BRANCH_NOTE: "",
    };
    const jaDefault = renderer.renderMarkdownTemplate(
      "github/pull-request/body.md",
      vars,
    );
    const jaExplicit = renderer.renderLocalizedMarkdownTemplate(
      "github/pull-request/body.md",
      "ja",
      vars,
    );
    const missingLocale = renderer.renderLocalizedMarkdownTemplate(
      "github/pull-request/body.md",
      "it",
      vars,
    );
    const enDefault = renderer.renderLocalizedMarkdownTemplate(
      "github/pull-request/body.md",
      "en",
      vars,
    );
    assert.equal(jaExplicit, jaDefault);
    assert.equal(missingLocale, enDefault);

    const tmpTemplates = mkdtempSync(join(tmpdir(), "toheros-tpl-"));
    try {
      mkdirSync(join(tmpTemplates, "github", "issue"), { recursive: true });
      writeFileSync(
        join(tmpTemplates, "github", "issue", "custom-only.md"),
        "JA_FALLBACK: {{VALUE}}",
        "utf8",
      );
      const customRenderer = new TemplateRenderer({
        templatesDir: tmpTemplates,
      });
      assert.equal(
        customRenderer.renderLocalizedMarkdownTemplate(
          "github/issue/custom-only.md",
          "en",
          { VALUE: "ok" },
        ),
        "JA_FALLBACK: ok",
      );
    } finally {
      rmSync(tmpTemplates, { recursive: true, force: true });
    }
  });

  it("keeps identical {{VARIABLE}} sets across all 4 English and Japanese templates and preserves spec-body structure", () => {
    for (const rel of TEMPLATE_FILES) {
      const jaContent = readFileSync(join(ROOT, "templates", rel), "utf8");
      const enContent = readFileSync(
        join(ROOT, "templates", "locales", "en", rel),
        "utf8",
      );
      assert.deepEqual(
        extractPlaceholderSet(enContent),
        extractPlaceholderSet(jaContent),
        `placeholder mismatch in ${rel}`,
      );
    }

    const enSpec = readFileSync(
      join(
        ROOT,
        "templates",
        "locales",
        "en",
        "github",
        "issue",
        "spec-body.md",
      ),
      "utf8",
    );
    assert.ok(enSpec.includes(SPEC_GENERATED_MARKER));
    assert.match(enSpec, /^## 1\.\s+Overview/m);
    assert.match(enSpec, /^## 2\.\s+.*Investigation/im);
    assert.match(enSpec, /^## 3\.\s+.*Acceptance Criteria/im);
    assert.match(enSpec, /^## 4\.\s+.*Test Plan/im);
    assert.match(enSpec, /^## 5\.\s+.*Risk Rationale/im);
  });

  it("prevents path traversal via invalid locale values and falls back safely", () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "toheros-escape-"));
    try {
      const templatesDir = join(tmpRoot, "templates");
      mkdirSync(join(templatesDir, "github", "issue"), { recursive: true });
      writeFileSync(
        join(templatesDir, "github", "issue", "spec-body.md"),
        "SAFE_BUILTIN",
        "utf8",
      );
      mkdirSync(join(tmpRoot, "github", "issue"), { recursive: true });
      writeFileSync(
        join(tmpRoot, "github", "issue", "spec-body.md"),
        "OUTSIDE_SECRET",
        "utf8",
      );
      mkdirSync(join(templatesDir, "secret", "github", "issue"), {
        recursive: true,
      });
      writeFileSync(
        join(templatesDir, "secret", "github", "issue", "spec-body.md"),
        "SIBLING_SECRET",
        "utf8",
      );

      const isolated = new TemplateRenderer({ templatesDir });
      for (const malicious of [
        "../..",
        "../../",
        "../secret",
        "/etc",
        "en/../../secret",
        "",
      ]) {
        assert.equal(
          isolated.renderLocalizedMarkdownTemplate(
            "github/issue/spec-body.md",
            malicious,
          ),
          "SAFE_BUILTIN",
          `expected safe fallback for locale="${malicious}"`,
        );
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("prioritizes caller overridePath over localized templates in renderMarkdownTemplateWithOverride", () => {
    const tmpRepo = mkdtempSync(join(tmpdir(), "toheros-override-"));
    try {
      mkdirSync(join(tmpRepo, ".github"), { recursive: true });
      writeFileSync(
        join(tmpRepo, ".github", "custom-pr.md"),
        "CUSTOM_OVERRIDE #{{ISSUE_NUMBER}}",
        "utf8",
      );

      const withOverride = renderer.renderMarkdownTemplateWithOverride(
        "github/pull-request/body.md",
        ".github/custom-pr.md",
        { ISSUE_NUMBER: 42, BASE_BRANCH_NOTE: "" },
        { repoRoot: tmpRepo, locale: "en" },
      );
      assert.equal(withOverride, "CUSTOM_OVERRIDE #42");

      const withoutOverrideEn = renderer.renderMarkdownTemplateWithOverride(
        "github/pull-request/body.md",
        "",
        { ISSUE_NUMBER: 42, BASE_BRANCH_NOTE: "" },
        { repoRoot: tmpRepo, locale: "en" },
      );
      assert.ok(
        withoutOverrideEn.includes(
          "This Pull Request was automatically implemented by Claude Code",
        ),
      );
    } finally {
      rmSync(tmpRepo, { recursive: true, force: true });
    }
  });
});
