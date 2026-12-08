import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardConfigDto } from "../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  IssueNumber,
  KanbanStatus,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
} from "../core/entities/vo/index.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";

const BOARD: BoardConfigDto = {
  owner: "org",
  projectNumber: 1,
  fields: { status: "Status", impact: "Impact", severity: "Severity" },
  statuses: {
    project: "Project",
    backlog: "Backlog",
    ready: "Ready",
    inprogress: "InProgress",
    inreview: "InReview",
    release: "Release",
    done: "Done",
    wait: "Wait",
  },
};

type RestCall = { path: string; method: string; body?: unknown };

const createMockHttp = (opts: {
  existingItems?: Array<{ id: string; isArchived: boolean; projectId: string }>;
}) => {
  const restCalls: RestCall[] = [],
    gqlCalls: string[] = [];
  const http: IGitHubHttpClient = {
    async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
      const method = init.method ?? "GET",
        body = init.body ? JSON.parse(String(init.body)) : undefined;
      restCalls.push({ path, method, body });
      if (path.endsWith("/issues/10") && method === "GET")
        return {
          node_id: "I_10",
          labels: [
            { name: "AI" },
            { name: "status:backlog" },
            { name: "impact:high" },
            { name: "severity:low" },
          ],
        } as T;
      return {} as T;
    },
    async graphql<T>(query: string): Promise<T> {
      gqlCalls.push(query);
      if (query.includes("projectsV2("))
        return {
          repository: {
            projectsV2: {
              nodes: [
                {
                  id: "PVT_1",
                  number: 1,
                  closed: false,
                  fields: {
                    nodes: [
                      {
                        id: "F_ST",
                        name: "Status",
                        options: [{ id: "O_READY", name: "Ready" }],
                      },
                    ],
                  },
                },
              ],
            },
          },
        } as T;
      if (query.includes("projectItems("))
        return {
          node: {
            projectItems: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: (opts.existingItems ?? []).map((i) => ({
                id: i.id,
                isArchived: i.isArchived,
                project: { id: i.projectId },
              })),
            },
          },
        } as T;
      if (query.includes("addProjectV2ItemById"))
        return { addProjectV2ItemById: { item: { id: "PVTI_new" } } } as T;
      return {} as T;
    },
  };
  return { http, restCalls, gqlCalls };
};

const count = (calls: string[], needle: string): number =>
  calls.filter((q) => q.includes(needle)).length;

describe("KanbanPresenter.syncIssueLabels / ensureItemId (search-first)", () => {
  it("syncIssueLabels updates exclusive labels via REST only and never calls GraphQL", async () => {
    const { http, restCalls, gqlCalls } = createMockHttp({});
    await new KanbanPresenter(http).syncIssueLabels({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      status: KanbanStatus.Ready,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    });

    assert.equal(gqlCalls.length, 0);
    const posted = restCalls
      .filter(
        (r) => r.method === "POST" && r.path.endsWith("/issues/10/labels"),
      )
      .map((r) => (r.body as { labels: string[] }).labels[0]);
    assert.deepEqual(posted, ["status:ready", "impact:low"]);
    const deleted = restCalls
      .filter((r) => r.method === "DELETE")
      .map((r) => r.path);
    assert.deepEqual(deleted, [
      "/repos/org/repo/issues/10/labels/status%3Abacklog",
      "/repos/org/repo/issues/10/labels/impact%3Ahigh",
    ]);
  });

  it("does not call addProjectV2ItemById when the issue already has an item in the target project", async () => {
    const { http, gqlCalls } = createMockHttp({
      existingItems: [
        { id: "PVTI_other", isArchived: false, projectId: "PVT_other" },
        { id: "PVTI_existing", isArchived: false, projectId: "PVT_1" },
      ],
    });
    const res = await new KanbanPresenter(http).syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      board: BOARD,
      status: KanbanStatus.Ready,
    });

    assert.equal(res.projectItemId, "PVTI_existing");
    assert.equal(count(gqlCalls, "addProjectV2ItemById"), 0);
    assert.equal(count(gqlCalls, "projectItems("), 1);
    assert.equal(count(gqlCalls, "unarchiveProjectV2Item"), 0);
    assert.equal(count(gqlCalls, "updateProjectV2ItemFieldValue"), 1);
  });

  it("unarchives an archived existing item without calling addProjectV2ItemById", async () => {
    const { http, gqlCalls } = createMockHttp({
      existingItems: [
        { id: "PVTI_archived", isArchived: true, projectId: "PVT_1" },
      ],
    });
    const res = await new KanbanPresenter(http).syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      board: BOARD,
      status: KanbanStatus.Ready,
    });

    assert.equal(res.projectItemId, "PVTI_archived");
    assert.equal(count(gqlCalls, "addProjectV2ItemById"), 0);
    assert.equal(count(gqlCalls, "unarchiveProjectV2Item"), 1);
  });

  it("calls addProjectV2ItemById exactly once when the issue is not yet in the project", async () => {
    const { http, gqlCalls } = createMockHttp({
      existingItems: [
        { id: "PVTI_other", isArchived: false, projectId: "PVT_other" },
      ],
    });
    const res = await new KanbanPresenter(http).syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      board: BOARD,
      status: KanbanStatus.Ready,
    });

    assert.equal(res.projectItemId, "PVTI_new");
    assert.equal(count(gqlCalls, "addProjectV2ItemById"), 1);
    assert.equal(count(gqlCalls, "projectItems("), 1);
    const searchIdx = gqlCalls.findIndex((q) => q.includes("projectItems(")),
      addIdx = gqlCalls.findIndex((q) => q.includes("addProjectV2ItemById"));
    assert.ok(searchIdx < addIdx);
  });
});
