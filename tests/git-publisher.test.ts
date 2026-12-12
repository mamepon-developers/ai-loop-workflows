import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PatchArtifactDto } from "../core/entities/dto/index.ts";
import type { IShellExecutor } from "../core/entities/utility/index.ts";
import {
  BranchName,
  CommitSha,
  GitAuthorVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitPublisher } from "../src/workspace/implement/GitPublisher.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

function fake(opts: { head?: string; failOn?: RegExp } = {}) {
  const runs: string[] = [];
  const captures: string[] = [];
  const shell = {
    run: (c: string) => {
      runs.push(c);
      if (opts.failOn?.test(c)) throw new Error("fail");
    },
    capture: (c: string) => {
      captures.push(c);
      if (c.startsWith("git diff --name-only")) return "x.ts\ny.ts\n";
      return `${opts.head ?? A}\n`;
    },
  } as unknown as IShellExecutor;
  return { pub: new GitPublisher(shell), runs, captures };
}

const patch: PatchArtifactDto = {
  baseSha: CommitSha.of(A),
  patch: new TextVo("diff --git a/x b/x\n"),
  changedFiles: [new TextVo("x")],
  modeChanges: [],
};

describe("GitPublisher", () => {
  it("applyVerified は HEAD 不一致で失敗しコマンドを発行しない", () => {
    const f = fake({ head: B });
    assert.throws(() => f.pub.applyVerified(patch, CommitSha.of(A)));
    assert.deepEqual(f.runs, []);
  });

  it("applyVerified は check → apply --index → commit の順に実行する", () => {
    const f = fake();
    const sha = f.pub.applyVerified(patch, CommitSha.of(A), { message: "m" });
    assert.equal(sha.getValue(), A);
    assert.match(f.runs[0] ?? "", /^git apply --check /);
    assert.match(f.runs[1] ?? "", /^git apply --index /);
    assert.match(f.runs[2] ?? "", /git commit -m 'm'$/);
  });

  it("git apply --check 失敗時は commit / push を行わない", () => {
    const f = fake({ failOn: /git apply --check/ });
    assert.throws(() => f.pub.applyVerified(patch, CommitSha.of(A)));
    assert.equal(f.runs.length, 1);
  });

  it("push は expectedRemote 指定時のみ --force-with-lease を付与する", () => {
    const f = fake();
    f.pub.push(new BranchName("feature/x"), CommitSha.of(B));
    f.pub.push(new BranchName("feature/x"), null);
    assert.equal(
      f.runs[0],
      `git push '--force-with-lease=feature/x:${B}' origin 'feature/x'`,
    );
    assert.equal(f.runs[1], "git push origin 'feature/x'");
    assert.ok(!f.runs[1]?.includes("force"));
  });

  it("applyVerified は GitAuthorVo 指定時に user.name / user.email を shellQuote して設定する (#649)", () => {
    const f = fake();
    const author = GitAuthorVo.of(
      "app's[bot]",
      "app[bot]@users.noreply.github.com",
    );
    f.pub.applyVerified(patch, CommitSha.of(A), { message: "m", author });
    assert.match(
      f.runs[2] ?? "",
      /^git config user\.name 'app'\\''s\[bot\]' && git config user\.email 'app\[bot\]@users\.noreply\.github\.com' && git commit -m 'm'$/,
    );
  });

  it("rebaseOnto は成功時 rebased=true を返す", () => {
    const f = fake();
    const r = f.pub.rebaseOnto(
      new BranchName("main"),
      new BranchName("feature/x"),
    );
    assert.equal(r.rebased.getValue(), true);
    assert.deepEqual(
      r.conflictedFiles.map((c) => c.getValue()),
      [],
    );
  });

  it("rebaseOnto は競合時に conflict を返し rebase --abort する", () => {
    const f = fake({ failOn: /^git rebase 'origin\/main'/ });
    const r = f.pub.rebaseOnto(
      new BranchName("main"),
      new BranchName("feature/x"),
    );
    assert.equal(r.rebased.getValue(), false);
    assert.deepEqual(
      r.conflictedFiles.map((c) => c.getValue()),
      ["x.ts", "y.ts"],
    );
    assert.ok(f.runs.includes("git rebase --abort"));
  });
});
