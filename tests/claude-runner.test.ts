import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractJsonFromModelOutput,
  MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS,
} from "./helpers/di-policy-adapters.ts";

describe("extractJsonFromModelOutput error handling", () => {
  it("throws when the envelope reports is_error with a string result", () => {
    const input = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: "API Error: overloaded",
    });
    assert.throws(
      () => extractJsonFromModelOutput(input),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes("error_during_execution") &&
        err.message.includes("API Error: overloaded"),
    );
  });

  it("throws instead of returning an object embedded in an is_error result", () => {
    const input = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: 'failed: {"a":1}',
    });
    assert.throws(
      () => extractJsonFromModelOutput(input),
      /Claude Code reported an error/,
    );
  });

  it("throws when an is_error envelope has no result field", () => {
    const input = JSON.stringify({
      type: "result",
      subtype: "error_max_turns",
      is_error: true,
    });
    assert.throws(() => extractJsonFromModelOutput(input), /error_max_turns/);
  });

  it("throws when a non-error envelope has no string result", () => {
    const input = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
    });
    assert.throws(
      () => extractJsonFromModelOutput(input),
      /Claude Code envelope did not contain a string result \(subtype: success\)/,
    );
  });

  it("truncates long is_error results to the preview limit", () => {
    const longResult = "x".repeat(MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS + 500);
    const input = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: longResult,
    });
    assert.throws(
      () => extractJsonFromModelOutput(input),
      (err: unknown) => {
        if (!(err instanceof Error)) return false;
        const prefix =
          "Claude Code reported an error (subtype: error_during_execution): ";
        assert.ok(err.message.startsWith(prefix));
        const resultPart = err.message.slice(prefix.length);
        assert.equal(resultPart.length, MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS);
        return true;
      },
    );
  });

  it("throws an explicit error with cause when the located JSON is invalid", () => {
    assert.throws(
      () => extractJsonFromModelOutput('Here: {"a": 1,, }'),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes("Failed to parse JSON object in model output") &&
        err.cause instanceof SyntaxError,
    );
  });

  it("throws an explicit error when the envelope result contains invalid JSON", () => {
    const input = JSON.stringify({
      type: "result",
      is_error: false,
      result: "{invalid}",
    });
    assert.throws(
      () => extractJsonFromModelOutput(input),
      /Failed to parse JSON object in model output/,
    );
  });

  it("previews from the JSON start when the parse fails after a long preamble", () => {
    const preamble = "p".repeat(MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS + 100);
    assert.throws(
      () => extractJsonFromModelOutput(`${preamble} {"broken": tru}`),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes("Failed to parse JSON object in model output") &&
        err.message.includes('{"broken": tru}'),
    );
  });

  it("throws when an event-array output ends with an is_error result event", () => {
    const input = JSON.stringify([
      { type: "system", subtype: "init" },
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        result: 'oops {"a":1}',
      },
    ]);
    assert.throws(
      () => extractJsonFromModelOutput(input),
      /Claude Code reported an error \(subtype: error_max_turns\)/,
    );
  });

  it("keeps the existing empty output error", () => {
    assert.throws(
      () => extractJsonFromModelOutput(""),
      /Claude Code returned empty output\./,
    );
    assert.throws(
      () => extractJsonFromModelOutput("   \n\t "),
      /Claude Code returned empty output\./,
    );
  });

  it("keeps the existing missing JSON object error", () => {
    assert.throws(
      () => extractJsonFromModelOutput("no json here"),
      /Failed to locate JSON object in model output/,
    );
  });
});

describe("extractJsonFromModelOutput regressions", () => {
  it("extracts fenced JSON from an envelope", () => {
    const input = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: '```json\n{"impact":"Low","severity":"Low"}\n```',
    });
    assert.deepEqual(extractJsonFromModelOutput(input), {
      impact: "Low",
      severity: "Low",
    });
  });

  it("extracts JSON surrounded by noise", () => {
    assert.deepEqual(
      extractJsonFromModelOutput(
        'Sure! Here it is: {"impact":"Medium"} Thanks.',
      ),
      { impact: "Medium" },
    );
  });

  it("returns a plain JSON object as-is", () => {
    assert.deepEqual(extractJsonFromModelOutput('{"impact":"Low"}'), {
      impact: "Low",
    });
  });

  it("extracts JSON from the result event of an event-array output", () => {
    const input = JSON.stringify([
      { type: "system", subtype: "init" },
      { type: "assistant", message: { content: [] } },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: '{"impact":"Low"}',
      },
    ]);
    assert.deepEqual(extractJsonFromModelOutput(input), { impact: "Low" });
  });

  it("returns a plain model object with a string result property as-is", () => {
    assert.deepEqual(
      extractJsonFromModelOutput('{"result":"ok","impact":"Low"}'),
      {
        result: "ok",
        impact: "Low",
      },
    );
  });

  it("extracts JSON from a non-error envelope result string", () => {
    const input = JSON.stringify({
      type: "result",
      is_error: false,
      result: '{"a":1}',
    });
    assert.deepEqual(extractJsonFromModelOutput(input), { a: 1 });
  });
});
