import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ReadmeTranslationLogic } from "../src/logic/implement/ReadmeTranslationLogic.ts";

const logic = new ReadmeTranslationLogic();

describe("ReadmeTranslationLogic", () => {
  it("複数ハンクの変更行範囲を昇順で返す", () => {
    const diff = "@@ -10,2 +12,3 @@ x\n-a\n+b\n@@ -1 +1 @@\n-a\n+b\n";
    const r = logic.extractChangedRanges(diff, true);
    assert.deepEqual(r.ranges, [
      { start: 1, end: 1 },
      { start: 12, end: 14 },
    ]);
    assert.equal(r.fullTranslation, false);
  });
  it("空 diff は空の範囲を返す", () => {
    assert.deepEqual(logic.extractChangedRanges("", true), {
      ranges: [],
      deletedAt: [],
      fullTranslation: false,
    });
  });
  it("追加のみのハンクで追加行範囲を返す", () => {
    const r = logic.extractChangedRanges("@@ -5,0 +6,2 @@\n+a\n+b\n", true);
    assert.deepEqual(r.ranges, [{ start: 6, end: 7 }]);
    assert.deepEqual(r.deletedAt, []);
  });
  it("削除のみのハンクは範囲と区別して返す", () => {
    const r = logic.extractChangedRanges("@@ -5,2 +4,0 @@\n-a\n-b\n", true);
    assert.deepEqual(r.ranges, []);
    assert.deepEqual(r.deletedAt, [4]);
  });
  it("README.en.md が存在しない場合は fullTranslation: true", () => {
    const r = logic.extractChangedRanges("@@ -1 +1 @@\n", false);
    assert.equal(r.fullTranslation, true);
    assert.deepEqual(r.ranges, []);
  });
});
