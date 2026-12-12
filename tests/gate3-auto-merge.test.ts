import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { PrMergeLogic } from "../src/logic/implement/PrMergeLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type {
  Gate3AutoMergeInputDto,
  Gate3ReasonCode,
} from "../src/logic/interfaces/IPrMergeLogic.ts";

const kanban = new KanbanLogic(),
  logic = new PrMergeLogic(
    new RiskLogic(kanban),
    kanban,
    new DiffGuardrailLogic(),
  ),
  baseLabels = [
    "AI",
    "auto-release:eligible",
    "impact:low",
    "severity:low",
  ] as const,
  base: Gate3AutoMergeInputDto = {
    gate3: { enabled: true, maxChangedFiles: 12, maxChangedLines: 400 },
    prLabels: baseLabels,
    changedFiles: 12,
    changedLines: 400,
    protectedPathChanged: false,
    mergeable: true,
    mergeableState: "clean",
    ciSucceeded: true,
    unresolvedReviewComments: 0,
    isParentProjectPr: false,
  },
  without = (...names: string[]): string[] =>
    baseLabels.filter((l) => !names.includes(l)),
  rejectCases: readonly [
    string,
    Partial<Gate3AutoMergeInputDto>,
    Gate3ReasonCode,
  ][] = [
    ["enabled=false", { gate3: { ...base.gate3, enabled: false } }, "disabled"],
    ["AI ラベルなし", { prLabels: without("AI") }, "missing_ai_label"],
    [
      "eligible なし",
      { prLabels: without("auto-release:eligible") },
      "missing_eligible_label",
    ],
    [
      "blocked あり",
      { prLabels: [...baseLabels, "auto-release:blocked"] },
      "blocked_label",
    ],
    ["Wait あり", { prLabels: [...baseLabels, "status:wait"] }, "wait_label"],
    [
      "Impact ラベルなし",
      { prLabels: without("impact:low") },
      "missing_risk_labels",
    ],
    [
      "Severity ラベルなし",
      { prLabels: without("severity:low") },
      "missing_risk_labels",
    ],
    [
      "Low×Medium は既定で不許可",
      { prLabels: [...without("severity:low"), "severity:medium"] },
      "risk_not_allowed",
    ],
    [
      "Medium×Low は既定で不許可",
      { prLabels: [...without("impact:low"), "impact:medium"] },
      "risk_not_allowed",
    ],
    ["ファイル数 13", { changedFiles: 13 }, "too_many_files"],
    ["行数 401", { changedLines: 401 }, "too_many_lines"],
    [
      "保護パス変更あり",
      { protectedPathChanged: true },
      "protected_path_changed",
    ],
    ["CI 未成功", { ciSucceeded: false }, "ci_not_success"],
    ["mergeable=false", { mergeable: false }, "not_mergeable"],
    ["dirty", { mergeableState: "dirty" }, "dirty"],
    [
      "未解決レビューコメントあり",
      { unresolvedReviewComments: 1 },
      "unresolved_review_comments",
    ],
    ["親 Project 統合 PR", { isParentProjectPr: true }, "parent_project_pr"],
  ];

describe("PrMergeLogic.evaluateGate3AutoMerge", () => {
  for (const [name, patch, code] of rejectCases)
    it(`${name} は shouldMerge=false / ${code}`, () => {
      assert.deepEqual(logic.evaluateGate3AutoMerge({ ...base, ...patch }), {
        shouldMerge: false,
        reasonCode: code,
      });
    });

  it("全条件を満たす境界値入力（Low×Low / 12 ファイル / 400 行）は shouldMerge=true", () => {
    assert.deepEqual(logic.evaluateGate3AutoMerge(base), {
      shouldMerge: true,
      reasonCode: "ok",
    });
  });

  it("gate3.riskMatrix で Low×Medium を許可すると Low×Medium の PR が通る", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: {
        ...base.gate3,
        riskMatrix: {
          Low: { Low: true, Medium: true, High: false },
          Medium: { Low: false, Medium: false, High: false },
          High: { Low: false, Medium: false, High: false },
        },
      },
      prLabels: [...without("severity:low"), "severity:medium"],
    });
    assert.equal(res.shouldMerge, true);
  });

  it("上限値 0 は無制限として扱う", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: { enabled: true, maxChangedFiles: 0, maxChangedLines: 0 },
      changedFiles: 9999,
      changedLines: 999999,
    });
    assert.equal(res.shouldMerge, true);
  });

  it("mergeable=null（未確定）は不許可", () => {
    assert.equal(
      logic.evaluateGate3AutoMerge({ ...base, mergeable: null }).reasonCode,
      "not_mergeable",
    );
  });
});

describe("evaluateGate3AutoMerge: リリース候補 PR (feature/tag-*) は自動マージ禁止 (#626)", () => {
  it("gate3 が有効でも feature/tag-<x.y.z> head の PR は release_candidate_pr で拒否する", () => {
    const d = logic.evaluateGate3AutoMerge({
      ...base,
      headBranch: "feature/tag-1.2.0",
    });
    assert.equal(d.shouldMerge, false);
    assert.equal(d.reasonCode, "release_candidate_pr");
  });
  it("通常の feature/issue-* head は従来どおりマージ可能", () => {
    const d = logic.evaluateGate3AutoMerge({
      ...base,
      headBranch: "feature/issue-1",
    });
    assert.equal(d.shouldMerge, true);
  });
});
