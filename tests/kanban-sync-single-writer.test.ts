import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

describe("Projects v2 single writer (kanban-sync)", () => {
  it("only SyncKanbanHandler calls syncIssueKanban( under src/handler/implement/", () => {
    const dir = join(import.meta.dirname, "..", "src", "handler", "implement");
    const callers = readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .filter((f) =>
        readFileSync(join(dir, f), "utf8").includes("syncIssueKanban("),
      );
    assert.deepEqual(callers, ["SyncKanbanHandler.ts"]);
  });
});
