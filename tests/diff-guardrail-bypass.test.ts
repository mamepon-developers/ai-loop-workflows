import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";

const logic = new DiffGuardrailLogic();
const globs = [".github/**", "package.json"];
const run = (numstat: string, rawDiffOutput = "") =>
  logic.evaluate({
    numstatOutput: numstat,
    rawDiffOutput,
    guardrails: { protectedGlobs: globs },
  });

describe("DiffGuardrailLogic 保護パス回避の防止", () => {
  it("rename の移動元が保護パスなら違反", () => {
    assert.equal(run("1\t1\t.github/a.yml => docs/a.yml").passed, false);
  });
  it("rename の移動先が保護パスなら違反", () => {
    assert.equal(run("1\t1\tdocs/a.yml => .github/a.yml").passed, false);
  });
  it("{a => b} 形式で移動元が保護パスなら違反", () => {
    assert.equal(run("1\t1\t{.github => docs}/c.yml").passed, false);
  });
  it("{a => b} 形式で移動先が保護パスなら違反", () => {
    assert.equal(run("1\t1\t{docs => .github}/c.yml").passed, false);
  });
  it("./ や重複スラッシュでも回避できない", () => {
    assert.equal(run("1\t1\t./.github//x.yml").passed, false);
    assert.equal(run("1\t1\t./package.json").passed, false);
  });
  it("`..` を含むパスでも回避できない", () => {
    assert.equal(run("1\t1\tsrc/../.github/x.yml").passed, false);
  });
  it("クォートされたパスでも回避できない", () => {
    assert.equal(run('1\t1\t".github/a b.yml"').passed, false);
    assert.equal(run('1\t1\t".github/\\346\\227\\245.yml"').passed, false);
  });
  it("日本語パスは正しく解釈され保護外なら通過", () => {
    const r = run('1\t1\t"docs/\\346\\227\\245\\346\\234\\254.md"');
    assert.equal(r.passed, true);
    assert.deepEqual(r.changedFiles, ["docs/日本.md"]);
  });
  it("大文字小文字違いでも回避できない", () => {
    assert.equal(run("1\t1\t.GitHub/x.yml").passed, false);
    assert.equal(run("1\t1\tPackage.json").passed, false);
  });
  it("シンボリックリンクの追加・変更を拒否する", () => {
    const raw =
      "diff --git a/docs/l b/docs/l\nnew file mode 120000\nindex 0000000..abc1234\n";
    const r = run("1\t0\tdocs/l", raw);
    assert.equal(r.passed, false);
    assert.ok(r.violations.some((v) => v.includes("Symbolic link")));
    const mod = "diff --git a/l b/l\nindex abc1234..def5678 120000\n";
    assert.equal(run("1\t1\tl", mod).passed, false);
  });
  it("通常ファイルの差分は symlink 違反にならない", () => {
    const raw =
      "diff --git a/a b/a\nindex abc1234..def5678 100644\n--- a/a\n+++ b/a\n";
    assert.equal(run("1\t1\ta", raw).passed, true);
  });
});
