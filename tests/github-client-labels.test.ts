import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGitHubClient } from "./helpers/di-github-client-adapter.ts";

function captureLabelCreation(): {
  posts: Array<Record<string, unknown>>;
  fetchImpl: typeof fetch;
} {
  const posts: Array<Record<string, unknown>> = [];
  const fetchImpl = (async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const method = init?.method ?? "GET";
    if (method === "GET") {
      return new Response(JSON.stringify({ message: "Not Found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    posts.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({}), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return { posts, fetchImpl };
}

describe("github-client ensureLabel", () => {
  it("creates a missing standard label with its color and description", async () => {
    const { posts, fetchImpl } = captureLabelCreation();
    const gh = createGitHubClient("test-token", { fetchImpl, maxRetries: 0 });
    await gh.ensureLabel("owner/repo", "status:wait");
    assert.deepEqual(posts, [
      {
        name: "status:wait",
        color: "cf222e",
        description: "Kanban Status: Wait (Red - requires human decision)",
      },
    ]);
  });

  it("creates an unknown label with the fallback color and no description key", async () => {
    const { posts, fetchImpl } = captureLabelCreation();
    const gh = createGitHubClient("test-token", { fetchImpl, maxRetries: 0 });
    await gh.ensureLabel("owner/repo", "custom-ai");
    assert.deepEqual(posts, [{ name: "custom-ai", color: "ededed" }]);
    assert.ok(!("description" in posts[0]));
  });
});
