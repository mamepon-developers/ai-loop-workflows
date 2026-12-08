import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import { DI_TYPES } from "../src/DITypes.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { PrMergeLogic } from "../src/logic/implement/PrMergeLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IDiffGuardrailLogic } from "../src/logic/interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../src/logic/interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";

function resolvePrMergeLogic(): IPrMergeLogic {
  const c = new Container();
  c.bind<IRiskLogic>(DI_TYPES.RiskLogic).to(RiskLogic).inSingletonScope();
  c.bind<IKanbanLogic>(DI_TYPES.KanbanLogic).to(KanbanLogic).inSingletonScope();
  c.bind<IDiffGuardrailLogic>(DI_TYPES.DiffGuardrailLogic)
    .to(DiffGuardrailLogic)
    .inSingletonScope();
  c.bind<IPrMergeLogic>(DI_TYPES.PrMergeLogic)
    .to(PrMergeLogic)
    .inSingletonScope();
  return c.get<IPrMergeLogic>(DI_TYPES.PrMergeLogic);
}

const logic = resolvePrMergeLogic();

const quota = (max: unknown, count: number) =>
  logic.evaluateDiscoveryQuota({
    loopConfig: { enabled: true, maxOpenAiBacklogIssues: max as number },
    openAiBacklogCount: count,
  });

describe("PrMergeLogic.evaluateDiscoveryQuota boundaries", () => {
  it("max=2, count=1 → true (1/2)", () => {
    assert.deepEqual(quota(2, 1), { shouldDiscover: true, reason: "1/2" });
  });
  it("max=2, count=2 → false (2/2)", () => {
    assert.deepEqual(quota(2, 2), { shouldDiscover: false, reason: "2/2" });
  });
  it("max=2, count=3 → false", () => {
    assert.equal(quota(2, 3).shouldDiscover, false);
  });
  it("max=0 is respected as a valid value (0/0 → false)", () => {
    assert.deepEqual(quota(0, 0), { shouldDiscover: false, reason: "0/0" });
  });
  it("max=1, count=0 → true", () => {
    assert.equal(quota(1, 0).shouldDiscover, true);
  });
});

describe("PrMergeLogic.evaluateDiscoveryQuota fallback to default (2)", () => {
  it("unspecified max, count=1 → true (1/2)", () => {
    assert.deepEqual(
      logic.evaluateDiscoveryQuota({
        loopConfig: { enabled: true },
        openAiBacklogCount: 1,
      }),
      { shouldDiscover: true, reason: "1/2" },
    );
  });
  it("unspecified max, count=2 → false", () => {
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig: { enabled: true },
        openAiBacklogCount: 2,
      }).shouldDiscover,
      false,
    );
  });
  it("NaN → default (1/2 → true)", () => {
    assert.deepEqual(quota(Number.NaN, 1), {
      shouldDiscover: true,
      reason: "1/2",
    });
  });
  it("Infinity → default (5/2 → false)", () => {
    assert.deepEqual(quota(Number.POSITIVE_INFINITY, 5), {
      shouldDiscover: false,
      reason: "5/2",
    });
  });
  it("negative → default (0/2 → true)", () => {
    assert.deepEqual(quota(-1, 0), { shouldDiscover: true, reason: "0/2" });
  });
  it("fractional → default (1/2 → true)", () => {
    assert.deepEqual(quota(1.5, 1), { shouldDiscover: true, reason: "1/2" });
  });
  it("numeric string → default (2/2 → false)", () => {
    assert.deepEqual(quota("3", 2), { shouldDiscover: false, reason: "2/2" });
  });
  it("null → default (1/2 → true)", () => {
    assert.deepEqual(quota(null, 1), { shouldDiscover: true, reason: "1/2" });
  });
});

describe("PrMergeLogic.evaluateDiscoveryQuota disabled / defaults", () => {
  for (const max of [Number.NaN, 10]) {
    it(`enabled=false returns disabled regardless of max=${max}`, () => {
      assert.deepEqual(
        logic.evaluateDiscoveryQuota({
          loopConfig: { enabled: false, maxOpenAiBacklogIssues: max },
          openAiBacklogCount: 0,
        }),
        { shouldDiscover: false, reason: "Discovery disabled." },
      );
    });
  }
  it("empty argument → true (0/2)", () => {
    assert.deepEqual(logic.evaluateDiscoveryQuota({}), {
      shouldDiscover: true,
      reason: "0/2",
    });
  });
});
