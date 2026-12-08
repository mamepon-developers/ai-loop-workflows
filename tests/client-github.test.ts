import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";

type RecordedRestCall = { path: string; method: string; body?: unknown };

describe("Client layer — GitHubLabelApi & interface purity", () => {
  it("keeps src/client/interfaces free of GitHubHttpClient / GitHubHttpError imports", () => {
    const dir = join(import.meta.dirname, "..", "src", "client", "interfaces");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const src = readFileSync(join(dir, file), "utf8");
      assert.doesNotMatch(
        src,
        /\b(?:IGitHubHttpClient|GitHubHttpClient|GitHubHttpError)\b/,
        file,
      );
    }
  });

  it("ensureLabel skips POST when GET succeeds, creates with color/description on miss, and swallows POST failure", async () => {
    const calls: RecordedRestCall[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "GET" && path.endsWith("/labels/AI")) return {} as T;
        if (method === "GET") throw new Error("404 Not Found");
        if (method === "POST" && (body as { name?: string })?.name === "race")
          throw new Error("422 Already Exists");
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubLabelApi(http),
      repo = new RepositorySlug("org/repo");

    await api.ensureLabel(repo, new LabelName("AI"), { color: "5319e7" });
    await api.ensureLabel(repo, "status:ready", {
      color: "0e8a16",
      description: "Ready for implementation",
    });
    await api.ensureLabel(repo, "race", { color: "ededed" });

    assert.deepEqual(calls, [
      { path: "/repos/org/repo/labels/AI", method: "GET", body: undefined },
      {
        path: "/repos/org/repo/labels/status%3Aready",
        method: "GET",
        body: undefined,
      },
      {
        path: "/repos/org/repo/labels",
        method: "POST",
        body: {
          name: "status:ready",
          color: "0e8a16",
          description: "Ready for implementation",
        },
      },
      { path: "/repos/org/repo/labels/race", method: "GET", body: undefined },
      {
        path: "/repos/org/repo/labels",
        method: "POST",
        body: { name: "race", color: "ededed" },
      },
    ]);
  });

  it("addLabels, setLabels, removeLabel, and listLabels issue expected REST paths, methods, and bodies", async () => {
    const calls: RecordedRestCall[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "DELETE") throw new Error("404 Label does not exist");
        if (method === "GET" && path === "/repos/org/repo/issues/42")
          return {
            labels: [{ name: "AI" }, { name: "auto-release:eligible" }],
          } as T;
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubLabelApi(http),
      repo = new RepositorySlug("org/repo");

    await api.addLabels(repo, new IssueNumber(15), []);
    await api.addLabels(repo, new IssueNumber(15), [
      new LabelName("AI"),
      "status:ready",
    ]);
    await api.setLabels(repo, new PullRequestNumber(42), [
      "AI",
      "auto-release:eligible",
    ]);
    await api.removeLabel(repo, new IssueNumber(15), "status:backlog");
    const listed = await api.listLabels(repo, new PullRequestNumber(42));

    assert.deepEqual(listed, ["AI", "auto-release:eligible"]);
    assert.deepEqual(calls, [
      {
        path: "/repos/org/repo/issues/15/labels",
        method: "POST",
        body: { labels: ["AI", "status:ready"] },
      },
      {
        path: "/repos/org/repo/issues/42/labels",
        method: "PUT",
        body: { labels: ["AI", "auto-release:eligible"] },
      },
      {
        path: "/repos/org/repo/issues/15/labels/status%3Abacklog",
        method: "DELETE",
        body: undefined,
      },
      {
        path: "/repos/org/repo/issues/42",
        method: "GET",
        body: undefined,
      },
    ]);
  });
});

describe("Client layer — GitHubIssueApi write operations", () => {
  it("createComment, updateBody, close, and create issue expected REST paths, methods, and bodies", async () => {
    const calls: RecordedRestCall[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "POST" && path === "/repos/org/repo/issues")
          return {
            id: 9001,
            node_id: "I_kwDO_267",
            number: 267,
            html_url: "https://github.com/org/repo/issues/267",
          } as T;
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubIssueApi(http),
      repo = new RepositorySlug("org/repo"),
      issueNum = new IssueNumber(25);

    await api.createComment(repo, issueNum, "hello comment");
    await api.updateBody(repo, issueNum, "## Updated Spec");
    await api.close(repo, issueNum);
    const created = await api.create(repo, {
      title: "feat: client issue api",
      body: "spec body",
      labels: [new LabelName("AI"), " status:backlog ", ""],
    });

    assert.equal(created.id, 9001);
    assert.equal(created.nodeId, "I_kwDO_267");
    assert.equal(created.issueNumber.getValue(), 267);
    assert.equal(created.htmlUrl, "https://github.com/org/repo/issues/267");
    assert.deepEqual(calls, [
      {
        path: "/repos/org/repo/issues/25/comments",
        method: "POST",
        body: { body: "hello comment" },
      },
      {
        path: "/repos/org/repo/issues/25",
        method: "PATCH",
        body: { body: "## Updated Spec" },
      },
      {
        path: "/repos/org/repo/issues/25",
        method: "PATCH",
        body: { state: "closed" },
      },
      {
        path: "/repos/org/repo/issues",
        method: "POST",
        body: {
          title: "feat: client issue api",
          body: "spec body",
          labels: ["AI", "status:backlog"],
        },
      },
    ]);
  });

  it("linkSubIssue links via GraphQL addSubIssue and falls back to REST sub_issues when GraphQL fails", async () => {
    const restCalls: RecordedRestCall[] = [],
      gqlCalls: Array<{
        query: string;
        variables?: Record<string, unknown>;
        headers?: Record<string, string>;
      }> = [];
    let shouldFailGql = false;
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        restCalls.push({ path, method, body });
        if (method === "GET" && path === "/repos/org/repo/issues/100")
          return { node_id: "I_parent_100" } as T;
        if (method === "GET" && path === "/repos/org/repo/issues/101")
          return { id: 5101, node_id: "I_child_101" } as T;
        return {} as T;
      },
      async graphql<T>(
        query: string,
        variables?: Record<string, unknown>,
        headers?: Record<string, string>,
      ): Promise<T> {
        gqlCalls.push({ query, variables, headers });
        if (shouldFailGql) throw new Error("sub_issues GraphQL unavailable");
        return { addSubIssue: { issue: { id: "I_parent_100" } } } as T;
      },
    };
    const api = new GitHubIssueApi(http),
      repo = new RepositorySlug("org/repo");

    await api.linkSubIssue(repo, {
      parentIssueNumber: new IssueNumber(100),
      parentNodeId: "I_parent_100",
      childIssueNumber: new IssueNumber(102),
      childNodeId: "I_child_102",
      childDatabaseId: 5102,
    });
    assert.equal(restCalls.length, 0);
    assert.equal(gqlCalls.length, 1);
    assert.match(gqlCalls[0].query, /addSubIssue\(/);
    assert.deepEqual(gqlCalls[0].variables, {
      parentId: "I_parent_100",
      childId: "I_child_102",
    });
    assert.deepEqual(gqlCalls[0].headers, { "GraphQL-Features": "sub_issues" });

    shouldFailGql = true;
    await api.linkSubIssue(repo, {
      parentIssueNumber: new IssueNumber(100),
      childIssueNumber: new IssueNumber(101),
    });
    assert.equal(gqlCalls.length, 2);
    assert.deepEqual(restCalls, [
      { path: "/repos/org/repo/issues/100", method: "GET", body: undefined },
      { path: "/repos/org/repo/issues/101", method: "GET", body: undefined },
      {
        path: "/repos/org/repo/issues/100/sub_issues",
        method: "POST",
        body: { sub_issue_id: 5101 },
      },
    ]);
  });
});
