import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeBackoffDelayMs,
  createGitHubClient,
  isRetryableHttpStatus,
  isTransientGraphQLError,
} from "./helpers/di-github-client-adapter.ts";

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...(extraHeaders ?? {}),
    },
  });
}

describe("github-client exponential backoff retry", () => {
  it("classifies retryable HTTP statuses and transient GraphQL errors accurately", () => {
    assert.equal(isRetryableHttpStatus(500), true);
    assert.equal(isRetryableHttpStatus(502), true);
    assert.equal(isRetryableHttpStatus(503), true);
    assert.equal(isRetryableHttpStatus(504), true);
    assert.equal(isRetryableHttpStatus(429), true);
    assert.equal(
      isRetryableHttpStatus(403, "You have exceeded a secondary rate limit"),
      true,
    );

    assert.equal(isRetryableHttpStatus(401), false);
    assert.equal(
      isRetryableHttpStatus(403, "Resource not accessible by integration"),
      false,
    );
    assert.equal(isRetryableHttpStatus(404), false);
    assert.equal(isRetryableHttpStatus(422), false);

    assert.equal(
      isTransientGraphQLError([
        {
          message:
            "Something went wrong while executing your query on 2026-12-04T03:07:56Z.",
        },
      ]),
      true,
    );
    assert.equal(
      isTransientGraphQLError([
        {
          type: "FORBIDDEN",
          message: "Resource not accessible by integration",
        },
      ]),
      false,
    );
  });

  it("computes exponential backoff with jitter and honors Retry-After header", () => {
    const d0 = computeBackoffDelayMs({
      attempt: 0,
      baseDelayMs: 1000,
      maxDelayMs: 15000,
      randomImpl: () => 0.5,
    });
    const d1 = computeBackoffDelayMs({
      attempt: 1,
      baseDelayMs: 1000,
      maxDelayMs: 15000,
      randomImpl: () => 0.5,
    });
    const d2 = computeBackoffDelayMs({
      attempt: 2,
      baseDelayMs: 1000,
      maxDelayMs: 15000,
      randomImpl: () => 0.5,
    });
    assert.equal(d0, 1250);
    assert.equal(d1, 2250);
    assert.equal(d2, 4250);

    const retryAfter = computeBackoffDelayMs({
      attempt: 0,
      baseDelayMs: 1000,
      maxDelayMs: 15000,
      retryAfterHeader: "7",
    });
    assert.equal(retryAfter, 7000);
  });

  it("retries transient REST 502/503 and network errors and succeeds when recovered", async () => {
    const sleeps: number[] = [];
    let calls = 0;

    const gh = createGitHubClient("test-token", {
      maxRetries: 3,
      baseDelayMs: 100,
      maxDelayMs: 2000,
      randomImpl: () => 0,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls++;
        if (calls === 1) {
          throw new TypeError("fetch failed: ECONNRESET");
        }
        if (calls === 2) {
          return new Response("<html>502 Bad Gateway</html>", { status: 502 });
        }
        return jsonResponse({ number: 21, title: "Recovered Issue" }, 200);
      },
    });

    const issue = await gh.getIssue("mamepon-developers/ai-loop-workflows", 21);
    assert.equal(issue.number, 21);
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [100, 200]);
  });

  it("retries HTTP 200 GraphQL transient internal errors and non-JSON 502 responses", async () => {
    const sleeps: number[] = [];
    let calls = 0;

    const gh = createGitHubClient("test-token", {
      maxRetries: 3,
      baseDelayMs: 50,
      maxDelayMs: 1000,
      randomImpl: () => 0,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls++;
        if (calls === 1) {
          return new Response("503 Service Unavailable", { status: 503 });
        }
        if (calls === 2) {
          return jsonResponse(
            {
              errors: [
                {
                  message:
                    "Something went wrong while executing your query on 2026-12-04T03:07:56Z.",
                },
              ],
            },
            200,
          );
        }
        return jsonResponse({ data: { viewer: { login: "bot" } } }, 200);
      },
    });

    const data = await gh.graphql<{ viewer: { login: string } }>(
      "query { viewer { login } }",
    );
    assert.equal(data.viewer.login, "bot");
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [50, 50]);
  });

  it("fails after exhausting maxRetries on persistent 503 errors", async () => {
    const sleeps: number[] = [];
    let calls = 0;

    const gh = createGitHubClient("test-token", {
      maxRetries: 3,
      baseDelayMs: 10,
      maxDelayMs: 100,
      randomImpl: () => 0,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        calls++;
        return new Response("Service Unavailable", { status: 503 });
      },
    });

    await assert.rejects(
      () => gh.rest("/repos/owner/repo/issues/1"),
      /failed \(503\)/,
    );
    assert.equal(calls, 4); // 1 initial + 3 retries
    assert.deepEqual(sleeps, [10, 20, 40]);
  });

  it("does NOT retry permanent 4xx REST errors or permanent GraphQL errors", async () => {
    let restCalls = 0;
    const sleeps: number[] = [];

    const gh = createGitHubClient("test-token", {
      maxRetries: 3,
      baseDelayMs: 10,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/graphql")) {
          restCalls++;
          return jsonResponse(
            {
              errors: [
                {
                  type: "FORBIDDEN",
                  message: "Resource not accessible by integration",
                },
              ],
            },
            200,
          );
        }
        restCalls++;
        return jsonResponse({ message: "Not Found" }, 404);
      },
    });

    await assert.rejects(
      () => gh.rest("/repos/owner/repo/issues/999"),
      /failed \(404\)/,
    );
    assert.equal(restCalls, 1);
    assert.equal(sleeps.length, 0);

    await assert.rejects(
      () => gh.graphql('query { organization(login: "x") { id } }'),
      /Resource not accessible by integration/,
    );
    assert.equal(restCalls, 2);
    assert.equal(sleeps.length, 0);
  });
});
