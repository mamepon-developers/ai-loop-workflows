import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AI_PROJECT_BRANCH_PREFIX } from "../src/core/constants.ts";
import {
  buildProjectBaseBranchName,
  evaluateProjectIntegrationAction,
  formatProjectBranchNote,
  resolveImplementationBaseBranch,
  shouldExplicitlyCloseLinkedIssueAfterMerge,
} from "../src/policies/risk-policy.ts";

describe("buildProjectBaseBranchName", () => {
  it("builds ai/project-<N> from the parent issue number", () => {
    assert.equal(AI_PROJECT_BRANCH_PREFIX, "ai/project-");
    assert.equal(buildProjectBaseBranchName(42), "ai/project-42");
  });

  it("throws for zero, negative, non-integer and NaN numbers", () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => buildProjectBaseBranchName(invalid));
    }
  });
});

describe("resolveImplementationBaseBranch", () => {
  it("uses the default branch when there is no parent", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: null,
      parentLabels: [],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("uses the default branch when the parent is not status:project", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:ready"],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("uses the default branch when the parent is status:project but the integration branch is missing", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:project"],
      projectBranchExists: false,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("uses ai/project-<N> when the parent is status:project and the integration branch exists", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["AI", "status:project"],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "ai/project-64");
    assert.equal(result.isProjectBranch, true);
    assert.ok(result.reason.length > 0);
  });

  it("resolves the parent's latest status:* label via label events", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:project", "status:done"],
      parentEvents: [
        { id: 1, event: "labeled", label: { name: "status:project" } },
        { id: 2, event: "labeled", label: { name: "status:done" } },
      ],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("falls back to the default branch for undefined, zero, negative, non-integer and NaN parent numbers", () => {
    for (const invalid of [undefined, 0, -1, 1.5, Number.NaN]) {
      const result = resolveImplementationBaseBranch({
        defaultBranch: "develop",
        parentIssueNumber: invalid,
        parentLabels: ["status:project"],
        projectBranchExists: true,
      });
      assert.equal(result.baseBranch, "develop", `input: ${String(invalid)}`);
      assert.equal(result.isProjectBranch, false);
    }
  });

  it("uses the last status:* label in the array when no parent events are given", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:done", "status:project"],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "ai/project-64");
    assert.equal(result.isProjectBranch, true);
  });
});

describe("shouldExplicitlyCloseLinkedIssueAfterMerge", () => {
  it("returns false when the base equals the default branch", () => {
    assert.equal(
      shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: "develop",
        defaultBranch: "develop",
      }),
      false,
    );
  });

  it("returns true for ai/project-* bases", () => {
    assert.equal(
      shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: "ai/project-64",
        defaultBranch: "develop",
      }),
      true,
    );
  });

  it("returns false when the base is empty", () => {
    assert.equal(
      shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: "",
        defaultBranch: "develop",
      }),
      false,
    );
  });

  it("returns false when the default branch is empty or whitespace", () => {
    for (const defaultBranch of ["", "   "]) {
      assert.equal(
        shouldExplicitlyCloseLinkedIssueAfterMerge({
          baseBranch: "develop",
          defaultBranch,
        }),
        false,
      );
    }
  });
});

describe("evaluateProjectIntegrationAction", () => {
  it("returns complete_parent when no integration branch exists", () => {
    const result = evaluateProjectIntegrationAction({
      projectBranchExists: false,
      existingIntegrationPrNumber: null,
    });
    assert.equal(result.action, "complete_parent");
  });

  it("returns open_integration_pr when the branch exists without an integration PR", () => {
    const result = evaluateProjectIntegrationAction({
      projectBranchExists: true,
      existingIntegrationPrNumber: null,
    });
    assert.equal(result.action, "open_integration_pr");
  });

  it("returns already_open when an integration PR exists", () => {
    const result = evaluateProjectIntegrationAction({
      projectBranchExists: true,
      existingIntegrationPrNumber: 123,
    });
    assert.equal(result.action, "already_open");
    assert.match(result.reason, /#123/);
  });

  it("treats undefined, zero, negative, non-integer and NaN PR numbers as no integration PR", () => {
    for (const invalid of [undefined, 0, -1, 1.5, Number.NaN]) {
      const result = evaluateProjectIntegrationAction({
        projectBranchExists: true,
        existingIntegrationPrNumber: invalid,
      });
      assert.equal(result.action, "open_integration_pr", `input: ${String(invalid)}`);
    }
  });
});

describe("formatProjectBranchNote", () => {
  it("renders the integration branch and its base branch", () => {
    assert.equal(
      formatProjectBranchNote({
        projectBranch: buildProjectBaseBranchName(64),
        baseBranch: "main",
      }),
      "統合ブランチ: `ai/project-64`（base: `main`）— 子 Issue の PR はこのブランチ向けに作成されます。",
    );
  });
});
