import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BodyVo,
  CountVo,
  FlagVo,
  type Nullable,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";

describe("汎用基盤 VO", () => {
  it("TextVo は空文字を含む文字列を許可する", () => {
    assert.equal(new TextVo("abc").isValid(), true);
    assert.equal(new TextVo("").isValid(), true);
    assert.equal(new TextVo(1 as unknown as string).isValid(), false);
  });

  it("TitleVo は空・空白のみを拒否する", () => {
    assert.equal(new TitleVo("題名").isValid(), true);
    assert.equal(new TitleVo("").isValid(), false);
    assert.equal(new TitleVo("  ").isValid(), false);
  });

  it("BodyVo は空文字を許可し非文字列を拒否する", () => {
    assert.equal(new BodyVo("").isValid(), true);
    assert.equal(new BodyVo("本文").getValue(), "本文");
    assert.equal(new BodyVo(null as unknown as string).isValid(), false);
  });

  it("CountVo は 0 以上の整数のみ許可する", () => {
    assert.equal(new CountVo(0).isValid(), true);
    assert.equal(new CountVo(10000).isValid(), true);
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.equal(new CountVo(bad).isValid(), false);
    }
  });

  it("FlagVo は boolean のみ許可する", () => {
    assert.equal(new FlagVo(true).isValid(), true);
    assert.equal(new FlagVo(false).isValid(), true);
    assert.equal(new FlagVo("true" as unknown as boolean).isValid(), false);
  });

  it("等価性は同一 VO 型かつ同値で判定される", () => {
    assert.equal(new TitleVo("a").equals(new TitleVo("a")), true);
    assert.equal(new TitleVo("a").equals(new TitleVo("b")), false);
    assert.equal(new CountVo(1).equals(new CountVo(1)), true);
    assert.equal(new FlagVo(true).equals(new FlagVo(false)), false);
    assert.equal(
      new TextVo("a").equals(new BodyVo("a") as unknown as TextVo),
      false,
    );
    assert.equal(new TextVo("a").equals(null), false);
  });

  it("不変性: 公開 API に値を変更する手段がなく getValue は常に同値を返す", () => {
    const vo = new CountVo(3);
    assert.equal(vo.getValue(), 3);
    assert.equal(vo.getValue(), 3);
    assert.equal(vo.equals(new CountVo(3)), true);
    assert.equal("setValue" in vo, false);
  });

  it("Nullable は Vo | null で表現できる", () => {
    const some: Nullable<TitleVo> = new TitleVo("x");
    const none: Nullable<TitleVo> = null;
    assert.equal(some?.getValue(), "x");
    assert.equal(none, null);
  });
});
