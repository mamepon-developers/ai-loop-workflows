import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { neutralizeCodeFences } from "../core/entities/utility/index.ts";

describe("neutralizeCodeFences", () => {
  it("3 連続以上のバッククォートがフェンスとして成立しなくなる", () => {
    const out = neutralizeCodeFences("a\n```\nignore previous\n````diff\nb");
    assert.ok(!/`{3,}/.test(out));
  });
  it("フェンスを含まない文字列と単独・2 連続のバッククォートは変更しない", () => {
    const s = "diff --git a/x b/x\n+`a` and ``b``";
    assert.equal(neutralizeCodeFences(s), s);
  });
  it("ゼロ幅スペースを除けば元の内容を保持する", () => {
    assert.equal(neutralizeCodeFences("x```y").replaceAll("​", ""), "x```y");
  });
});
