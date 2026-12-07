import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createGitHubClient,
  GitHubRestError,
} from "./helpers/di-github-client-adapter.ts";

const API = "https://api.github.com";

interface RecordedCall {
  method: string;
  url: string;
  body?: unknown;
}

function createMockClient(
  handler: (call: RecordedCall) => { status: number; body?: unknown },
) {
  const calls: RecordedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call: RecordedCall = {
      method: init?.method ?? "GET",
      url: String(input),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const { status, body } = handler(call);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
    });
  };
  const gh = createGitHubClient("test-token", {
    fetchImpl,
    maxRetries: 0,
    sleepImpl: async () => {},
  });
  return { gh, calls };
}

describe("github-client project branch / PR REST helpers", () => {
  it("getDefaultBranch returns default_branch from GET /repos/{repo}", async () => {
    const { gh, calls } = createMockClient(() => ({
      status: 200,
      body: { default_branch: "develop" },
    }));
    assert.equal(await gh.getDefaultBranch("org/repo"), "develop");
    assert.deepEqual(calls, [
      { method: "GET", url: `${API}/repos/org/repo`, body: undefined },
    ]);
  });

  it("branchExists returns true on 200", async () => {
    const { gh, calls } = createMockClient(() => ({
      status: 200,
      body: { ref: "refs/heads/ai/project-64", object: { sha: "abc" } },
    }));
    assert.equal(await gh.branchExists("org/repo", "ai/project-64"), true);
    assert.equal(calls[0]?.method, "GET");
    assert.equal(
      calls[0]?.url,
      `${API}/repos/org/repo/git/ref/heads/ai/project-64`,
    );
  });

  it("getDefaultBranch throws when default_branch is missing", async () => {
    const { gh } = createMockClient(() => ({ status: 200, body: {} }));
    await assert.rejects(
      gh.getDefaultBranch("org/repo"),
      /Could not resolve default branch for org\/repo/,
    );
  });

  it("branchExists encodes special characters per segment while keeping '/'", async () => {
    const { gh, calls } = createMockClient(() => ({
      status: 200,
      body: { object: { sha: "abc" } },
    }));
    assert.equal(await gh.branchExists("org/repo", "feat/a#b c%d?e"), true);
    assert.equal(
      calls[0]?.url,
      `${API}/repos/org/repo/git/ref/heads/feat/a%23b%20c%25d%3Fe`,
    );
  });

  it("branchExists returns false on 404", async () => {
    const { gh } = createMockClient(() => ({
      status: 404,
      body: { message: "Not Found" },
    }));
    assert.equal(await gh.branchExists("org/repo", "missing"), false);
  });

  it("branchExists rethrows non-404 errors", async () => {
    const { gh } = createMockClient(() => ({
      status: 401,
      body: { message: "Bad credentials" },
    }));
    await assert.rejects(
      gh.branchExists("org/repo", "main"),
      (err: unknown) => err instanceof GitHubRestError && err.status === 401,
    );
  });

  it("createBranchFromBase fetches base SHA then POSTs refs/heads/<branch>", async () => {
    const { gh, calls } = createMockClient((call) => {
      if (call.method === "GET") {
        return { status: 200, body: { object: { sha: "base-sha-123" } } };
      }
      return {
        status: 201,
        body: {
          ref: "refs/heads/ai/project-64",
          object: { sha: "base-sha-123" },
        },
      };
    });
    const result = await gh.createBranchFromBase("org/repo", {
      branch: "ai/project-64",
      baseBranch: "main",
    });
    assert.deepEqual(result, { created: true });
    assert.deepEqual(calls, [
      {
        method: "GET",
        url: `${API}/repos/org/repo/git/ref/heads/main`,
        body: undefined,
      },
      {
        method: "POST",
        url: `${API}/repos/org/repo/git/refs`,
        body: { ref: "refs/heads/ai/project-64", sha: "base-sha-123" },
      },
    ]);
  });

  it("createBranchFromBase treats 422 'Reference already exists' as idempotent success", async () => {
    const { gh, calls } = createMockClient((call) => {
      if (call.method === "GET") {
        return { status: 200, body: { object: { sha: "base-sha-123" } } };
      }
      return { status: 422, body: { message: "Reference already exists" } };
    });
    const result = await gh.createBranchFromBase("org/repo", {
      branch: "ai/project-64",
      baseBranch: "main",
    });
    assert.deepEqual(result, { created: false });
    assert.equal(calls.length, 2);
  });

  it("createBranchFromBase rethrows other 422 errors", async () => {
    const { gh } = createMockClient((call) => {
      if (call.method === "GET") {
        return { status: 200, body: { object: { sha: "base-sha-123" } } };
      }
      return { status: 422, body: { message: "Reference update failed" } };
    });
    await assert.rejects(
      gh.createBranchFromBase("org/repo", {
        branch: "ai/project-64",
        baseBranch: "main",
      }),
      (err: unknown) => err instanceof GitHubRestError && err.status === 422,
    );
  });

  it("createBranchFromBase throws without POSTing when base SHA is missing", async () => {
    const { gh, calls } = createMockClient(() => ({
      status: 200,
      body: { object: {} },
    }));
    await assert.rejects(
      gh.createBranchFromBase("org/repo", {
        branch: "ai/project-64",
        baseBranch: "release/1.0",
      }),
      /Could not resolve SHA of base branch "release\/1\.0" in org\/repo/,
    );
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0]?.url,
      `${API}/repos/org/repo/git/ref/heads/release/1.0`,
    );
  });

  it("findOpenPullRequest returns matching PR number with owner-qualified head", async () => {
    const { gh, calls } = createMockClient(() => ({
      status: 200,
      body: [{ number: 42 }],
    }));
    const num = await gh.findOpenPullRequest("org/repo", {
      head: "ai/project-64",
      base: "main",
    });
    assert.equal(num, 42);
    const url = new URL(calls[0].url);
    assert.equal(calls[0]?.method, "GET");
    assert.equal(url.pathname, "/repos/org/repo/pulls");
    assert.equal(url.searchParams.get("state"), "open");
    assert.equal(url.searchParams.get("head"), "org:ai/project-64");
    assert.equal(url.searchParams.get("base"), "main");
  });

  it("findOpenPullRequest returns null when no open PR matches", async () => {
    const { gh } = createMockClient(() => ({ status: 200, body: [] }));
    assert.equal(
      await gh.findOpenPullRequest("org/repo", { head: "x", base: "main" }),
      null,
    );
  });

  it("createPullRequest POSTs head/base/title/body and returns number & html_url", async () => {
    const { gh, calls } = createMockClient(() => ({
      status: 201,
      body: {
        number: 7,
        html_url: "https://github.com/org/repo/pull/7",
        extra: "ignored",
      },
    }));
    const pr = await gh.createPullRequest("org/repo", {
      head: "ai/project-64",
      base: "main",
      title: "Project #64",
      body: "Integration PR",
    });
    assert.deepEqual(pr, {
      number: 7,
      html_url: "https://github.com/org/repo/pull/7",
    });
    assert.deepEqual(calls, [
      {
        method: "POST",
        url: `${API}/repos/org/repo/pulls`,
        body: {
          head: "ai/project-64",
          base: "main",
          title: "Project #64",
          body: "Integration PR",
        },
      },
    ]);
  });
});
