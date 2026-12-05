import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CONFIG } from "../src/core/config-loader.ts";
import { createGitHubClient } from "../src/core/github-client.ts";
import { renderPrompt } from "../src/core/template-engine.ts";

describe("project hierarchy client & project-decomposer prompt integration", () => {
  it("renders project-decomposer.md with repo guardrail limits cleanly", () => {
    const rendered = renderPrompt("project-decomposer.md", {
      ISSUE_TITLE: "feat: Project management overhaul",
      ISSUE_BODY: "Split into safe PR-sized tasks",
      HUMAN_COMMENTS: "(補足コメントなし)",
      REPO_CONFIG_JSON: "{}",
      ALLOWED_RISK_CELLS: "`Low × Low`・`Low × Medium`・`Medium × Low`",
      MAX_CHANGED_FILES: "12",
      MAX_CHANGED_LINES: "300",
      PROTECTED_GLOBS: ".github/**, package.json",
    });
    assert.ok(rendered.includes("feat: Project management overhaul"));
    assert.ok(rendered.includes("`12` 以内"));
    assert.ok(rendered.includes("`300` 以内"));
    assert.ok(rendered.includes(".github/**, package.json"));
  });

  it("auto-transitions parent Project issue to Done and closes it when the last child sub-issue syncs to Release", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body: parsedBody });

      if (url.endsWith("/graphql")) {
        const query = String(parsedBody?.query ?? "");
        const vars = parsedBody?.variables ?? {};

        // 1. resolveCallerBoard -> return empty repo projects so board GraphQL mutations are skipped cleanly
        if (query.includes("projectsV2(")) {
          return new Response(
            JSON.stringify({ data: { repository: { projectsV2: { nodes: [] } } } }),
            { status: 200 },
          );
        }

        // 2. getIssueHierarchy for child #102 -> parent #100 (OPEN, status:project) with sub-issues #101 & #102 both in status:release
        if (query.includes("subIssues(") && vars.issueNumber === 102) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  issue: {
                    id: "I_child_102",
                    databaseId: 1002,
                    number: 102,
                    title: "Child task 2",
                    state: "CLOSED",
                    parent: {
                      id: "I_parent_100",
                      databaseId: 1000,
                      number: 100,
                      title: "Parent Project",
                      state: "OPEN",
                      labels: { nodes: [{ name: "AI" }, { name: "status:project" }] },
                      subIssues: {
                        nodes: [
                          {
                            id: "I_child_101",
                            databaseId: 1001,
                            number: 101,
                            title: "Child task 1",
                            state: "CLOSED",
                            labels: { nodes: [{ name: "AI" }, { name: "status:release" }] },
                          },
                          {
                            id: "I_child_102",
                            databaseId: 1002,
                            number: 102,
                            title: "Child task 2",
                            state: "CLOSED",
                            labels: { nodes: [{ name: "AI" }, { name: "status:release" }] },
                          },
                        ],
                      },
                    },
                    subIssues: { nodes: [] },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        // 3. addSubIssue mutation
        if (query.includes("addSubIssue(")) {
          return new Response(
            JSON.stringify({
              data: {
                addSubIssue: {
                  issue: { id: vars.parentId },
                  subIssue: { id: vars.childId },
                },
              },
            }),
            { status: 200 },
          );
        }
      }

      // REST GET issue #102
      if (method === "GET" && url.endsWith("/repos/org/repo/issues/102")) {
        return new Response(
          JSON.stringify({
            id: 1002,
            number: 102,
            node_id: "I_child_102",
            title: "Child task 2",
            body: "",
            state: "open",
            labels: [{ name: "AI" }, { name: "status:inreview" }],
          }),
          { status: 200 },
        );
      }

      // REST GET parent issue #100
      if (method === "GET" && url.endsWith("/repos/org/repo/issues/100")) {
        return new Response(
          JSON.stringify({
            id: 1000,
            number: 100,
            node_id: "I_parent_100",
            title: "Parent Project",
            body: "",
            state: "open",
            labels: [{ name: "AI" }, { name: "status:project" }],
          }),
          { status: 200 },
        );
      }

      // Label checks / mutations / comments / PATCH close
      return new Response(JSON.stringify({ id: 1, number: 100 }), { status: 200 });
    };

    const gh = createGitHubClient("test-token", {
      fetchImpl: mockFetch,
      maxRetries: 0,
    });

    await gh.addSubIssue("org/repo", {
      parentIssueNumber: 100,
      parentNodeId: "I_parent_100",
      childIssueNumber: 102,
      childNodeId: "I_child_102",
      childDatabaseId: 1002,
    });

    await gh.syncIssueKanban({
      repo: "org/repo",
      issueNumber: 102,
      board: { ...DEFAULT_CONFIG.board, projectNumber: null },
      statusKey: "release",
    });

    // Verify parent #100 received status:done, had status:project removed, and was closed as completed
    const parentLabelPosts = calls.filter(
      (c) =>
        c.method === "POST" &&
        c.url.endsWith("/repos/org/repo/issues/100/labels"),
    );
    assert.equal(parentLabelPosts.length, 1);
    assert.deepEqual(parentLabelPosts[0].body, { labels: ["status:done"] });

    const parentStaleDelete = calls.some(
      (c) =>
        c.method === "DELETE" &&
        c.url.endsWith("/repos/org/repo/issues/100/labels/status%3Aproject"),
    );
    assert.equal(parentStaleDelete, true);

    const parentClosePatch = calls.find(
      (c) =>
        c.method === "PATCH" && c.url.endsWith("/repos/org/repo/issues/100"),
    );
    assert.ok(parentClosePatch);
    assert.deepEqual(parentClosePatch.body, {
      state: "closed",
      state_reason: "completed",
    });
  });
});
