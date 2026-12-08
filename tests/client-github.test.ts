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
