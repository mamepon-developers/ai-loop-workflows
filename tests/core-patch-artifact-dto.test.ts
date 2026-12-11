import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  PatchArtifactDto,
  RebaseResultDto,
} from "../core/entities/dto/index.ts";
import { parseThinkResult } from "../core/entities/dto/index.ts";
import {
  BranchName,
  CommitSha,
  FlagVo,
  TextVo,
} from "../core/entities/vo/index.ts";

const SHA = "a".repeat(40);

describe("CommitSha", () => {
  it("40 桁 16 進を受理し小文字に正規化する", () => {
    const sha = CommitSha.of("ABCDEF0123456789ABCDEF0123456789ABCDEF01");
    assert.equal(sha.isValid(), true);
    assert.equal(sha.getValue(), "abcdef0123456789abcdef0123456789abcdef01");
  });

  it("不正値を拒否する", () => {
    for (const v of ["", "abc", "g".repeat(40), "a".repeat(41), ` ${SHA}`]) {
      assert.equal(CommitSha.of(v).isValid(), false, v);
    }
  });
});

describe("PatchArtifactDto / RebaseResultDto", () => {
  it("VO と readonly プロパティで構成できる", () => {
    const patch: PatchArtifactDto = {
      baseSha: CommitSha.of(SHA),
      patch: new TextVo("diff"),
      changedFiles: [new TextVo("a.ts")],
      modeChanges: [
        {
          path: new TextVo("a.sh"),
          oldMode: new TextVo("100644"),
          newMode: new TextVo("100755"),
        },
      ],
    };
    const rebase: RebaseResultDto = {
      branch: new BranchName("feature/issue-1"),
      headSha: CommitSha.of(SHA),
      rebased: new FlagVo(true),
      conflictedFiles: [],
    };
    assert.equal(patch.baseSha.isValid(), true);
    assert.equal(rebase.branch.isValid(), true);
  });
});

describe("parseThinkResult", () => {
  const valid = {
    schemaVersion: 1,
    status: "success",
    qualityGates: [{ name: "lint", passed: true }],
    acceptanceCriteria: [{ criterion: "x", satisfied: true }],
  };

  it("正しい JSON を受理する", () => {
    const r = parseThinkResult(valid);
    assert.equal(r.success, true);
    assert.equal(r.success && r.data?.status.getValue(), "success");
  });

  it("スキーマ違反・未知フィールド・型不一致を fail にする", () => {
    const bad: unknown[] = [
      null,
      [],
      { ...valid, extra: 1 },
      { ...valid, schemaVersion: 2 },
      { ...valid, status: "nope" },
      { ...valid, qualityGates: "x" },
      { ...valid, qualityGates: [{ name: "lint", passed: "yes" }] },
      { ...valid, qualityGates: [{ name: "lint", passed: true, x: 1 }] },
      { ...valid, acceptanceCriteria: [{ criterion: 1, satisfied: true }] },
      { schemaVersion: 1, status: "success" },
    ];
    for (const b of bad) {
      assert.equal(parseThinkResult(b).success, false, JSON.stringify(b));
    }
  });
});
