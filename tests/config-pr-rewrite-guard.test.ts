import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateDiffGuardrails,
  runQualityGates,
} from "./helpers/di-policy-adapters.ts";

describe("PR 経由の設定ファイル書き換え対策 (#440)", () => {
  it("設定ファイルの変更は protectedGlobs が空でもガードレール違反になる", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "3\t1\t.github/toheros.config.json",
      config: { guardrails: { protectedGlobs: [] } },
    });
    assert.equal(res.passed, false);
    assert.match(res.violations.join("\n"), /toheros\.config\.json/);
  });

  it("protectedGlobs をカスタマイズしても設定ファイルの変更は検出される", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "1\t1\t.github/toheros.config.json",
      config: { guardrails: { protectedGlobs: ["docs/**"] } },
    });
    assert.equal(res.passed, false);
  });

  it("設定ファイルのリネーム元も検出される", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "0\t0\t.github/{toheros.config.json => x.json}",
      config: { guardrails: { protectedGlobs: [] } },
    });
    assert.equal(res.passed, false);
  });

  it("runQualityGates はトークン類を除去した環境で PR 由来コマンドを実行する", () => {
    const keys = [
      "GITHUB_TOKEN",
      "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
      "ANTHROPIC_API_KEY_TOKEN",
      "PROJECT_PAT",
    ];
    const saved = keys.map((k) => process.env[k]);
    for (const k of keys) process.env[k] = "secret";
    const seen: NodeJS.ProcessEnv[] = [];
    try {
      runQualityGates({ commands: { lint: "x", test: "y" } }, (_c, opts) => {
        seen.push(opts?.env ?? process.env);
      });
    } finally {
      keys.forEach((k, i) => {
        if (saved[i] === undefined) delete process.env[k];
        else process.env[k] = saved[i];
      });
    }
    assert.equal(seen.length, 2);
    for (const env of seen)
      for (const k of keys) assert.equal(env[k], undefined);
  });
});
