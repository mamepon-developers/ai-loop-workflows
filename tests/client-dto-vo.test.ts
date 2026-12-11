import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  ClientActorVo,
  CountVo,
  FlagVo,
  IssueNumber,
  IssueStateFilterVo,
  ItemStateVo,
  LabelColorVo,
  LabelName,
  LabelTargetVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
  TitleVo,
  ValueObject,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";

describe("ClientVo 単体テスト（等価性・不変性・不正値拒否）(#594)", () => {
  it("ItemStateVo / IssueStateFilterVo / BranchCreateResultVo / LabelTargetVo / LabelColorVo の妥当性と等価性", () => {
    assert.equal(ItemStateVo.Open.isValid(), true);
    assert.equal(ItemStateVo.Closed.isValid(), true);
    assert.equal(ItemStateVo.from("CLOSED").equals(ItemStateVo.Closed), true);
    assert.equal(ItemStateVo.from("open").equals(ItemStateVo.Open), true);
    assert.equal(ItemStateVo.from(undefined).equals(ItemStateVo.Open), true);
    assert.equal(
      new ItemStateVo("merged" as unknown as "open").isValid(),
      false,
    );

    assert.equal(IssueStateFilterVo.All.isValid(), true);
    assert.equal(
      new IssueStateFilterVo("draft" as unknown as "open").isValid(),
      false,
    );

    assert.equal(BranchCreateResultVo.Created.isValid(), true);
    assert.equal(BranchCreateResultVo.Exists.isValid(), true);
    assert.equal(
      BranchCreateResultVo.Created.equals(BranchCreateResultVo.Exists),
      false,
    );
    assert.equal(
      new BranchCreateResultVo("failed" as unknown as "created").isValid(),
      false,
    );

    assert.equal(LabelTargetVo.Issue.isValid(), true);
    assert.equal(LabelTargetVo.PullRequest.isValid(), true);
    assert.equal(
      new LabelTargetVo("board" as unknown as "issue").isValid(),
      false,
    );

    assert.equal(new LabelColorVo("5319e7").isValid(), true);
    assert.equal(new LabelColorVo("0E8A16").isValid(), true);
    for (const bad of ["", "#5319e7", "5319e", "5319e70", "zzzzzz"]) {
      assert.equal(new LabelColorVo(bad).isValid(), false, bad);
    }
  });

  it("ClientActorVo の等価性・不変性・null 許容・不正値拒否", () => {
    const a = ClientActorVo.fromPlain({ login: "alice", type: "User" });
    const b = ClientActorVo.fromPlain({ login: "alice", type: "User" });
    const bot = ClientActorVo.fromPlain({ login: "toheros[bot]", type: null });
    assert.ok(a && b && bot);
    assert.equal(a.isValid(), true);
    assert.equal(bot.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(bot), false);
    assert.equal(a.equals(null), false);
    assert.equal(Object.isFrozen(a.getValue()), true);
    assert.deepEqual(bot.toPlain(), { login: "toheros[bot]", type: null });
    assert.equal(ClientActorVo.fromPlain(null), null);
    assert.equal(
      new ClientActorVo({
        login: "raw" as unknown as TextVo,
        type: null,
      }).isValid(),
      false,
    );
  });
});

describe("GitHub 具象クライアントの VO 生成検証 (#594)", () => {
  const repo = new RepositorySlug("acme/toheros");

  it("GitHubIssueApi が getIssue / listEvents / listComments / create の全フィールドを VO として返す", async () => {
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        if (init.method === "POST")
          return {
            id: 42,
            node_id: "I_42",
            number: 42,
            html_url: "https://github.com/acme/toheros/issues/42",
          } as T;
        if (path.includes("/events?"))
          return [
            {
              id: 7,
              event: "labeled",
              created_at: "2026-12-11T00:00:00Z",
              label: { name: "status:ready" },
            },
          ] as T;
        if (path.includes("/comments?"))
          return [
            {
              body: "human comment",
              created_at: "2026-12-11T01:00:00Z",
              author_association: "MEMBER",
              user: { login: "alice", type: "User" },
            },
          ] as T;
        return {
          number: 10,
          node_id: "I_10",
          state: "OPEN",
          title: "VO Issue",
          body: "Spec",
          labels: [{ name: "AI" }],
          parent_issue_url:
            "https://api.github.com/repos/acme/toheros/issues/1",
          sub_issues_summary: { total: 3 },
          author_association: "OWNER",
          user: { login: "owner", type: "User" },
        } as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubIssueApi(http);
    const issue = await api.getIssue(repo, new IssueNumber(10));
    assert.ok(issue.issueNumber instanceof IssueNumber);
    assert.ok(issue.nodeId instanceof TextVo && issue.nodeId.isValid());
    assert.ok(issue.state instanceof ItemStateVo && issue.state.isValid());
    assert.ok(issue.title instanceof TextVo && issue.title.isValid());
    assert.ok(issue.body instanceof BodyVo && issue.body.isValid());
    assert.ok(issue.labels.every((l) => l instanceof LabelName && l.isValid()));
    assert.ok(issue.isPullRequest instanceof FlagVo);
    assert.ok(
      issue.hasParent instanceof FlagVo && issue.hasParent.getValue() === true,
    );
    assert.ok(
      issue.subIssueCount instanceof CountVo &&
        issue.subIssueCount.getValue() === 3,
    );
    assert.ok(issue.authorAssociation instanceof TextVo);
    assert.ok(issue.user instanceof ClientActorVo && issue.user.isValid());

    const [ev] = await api.listEvents(repo, new IssueNumber(10));
    assert.ok(ev.id instanceof CountVo && ev.id.getValue() === 7);
    assert.ok(ev.event instanceof TextVo && ev.event.getValue() === "labeled");
    assert.ok(ev.createdAt instanceof TextVo);
    assert.ok(
      ev.label instanceof LabelName && ev.label.getValue() === "status:ready",
    );

    const [cm] = await api.listComments(repo, new IssueNumber(10));
    assert.ok(
      cm.body instanceof BodyVo && cm.body.getValue() === "human comment",
    );
    assert.ok(
      cm.authorAssociation instanceof TextVo &&
        cm.authorAssociation.getValue() === "MEMBER",
    );
    assert.ok(cm.user instanceof ClientActorVo && cm.user.isValid());

    const created = await api.create(repo, {
      title: new TitleVo("New"),
      body: new BodyVo("Body"),
      labels: [new LabelName("AI")],
    });
    assert.ok(created.id instanceof CountVo && created.id.getValue() === 42);
    assert.ok(created.nodeId instanceof TextVo);
    assert.ok(created.htmlUrl instanceof TextVo);
  });

  it("GitHubPullRequestApi / GitHubLabelApi / GitHubProjectBoardApi が VO 構成の DTO を返す", async () => {
    let conflict = false;
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        if (init.method === "POST" && path.endsWith("/pulls")) {
          if (conflict)
            throw new GitHubHttpError("A pull request already exists", 422);
          return {
            number: 99,
            html_url: "https://github.com/acme/toheros/pull/99",
          } as T;
        }
        if (path.includes("/files?"))
          return [{ filename: "src/a.ts", additions: 5, deletions: 2 }] as T;
        if (path.endsWith("/issues/99"))
          return { labels: [{ name: "AI" }] } as T;
        return {
          number: 99,
          state: "open",
          title: "PR title",
          body: "Refs #10",
          head: { ref: "feature/issue-10" },
          base: { ref: "develop" },
          labels: [{ name: "AI" }],
          mergeable: true,
          mergeable_state: "clean",
        } as T;
      },
      async graphql<T>(query: string): Promise<T> {
        if (query.includes("addProjectV2ItemById"))
          return { addProjectV2ItemById: { item: { id: "PVTI_9" } } } as T;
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
                        id: "F_1",
                        name: "Status",
                        options: [{ id: "O_1", name: "Ready" }],
                      },
                    ],
                  },
                },
              ],
            },
          },
        } as T;
      },
    };
    const prApi = new GitHubPullRequestApi(http),
      labelApi = new GitHubLabelApi(http),
      boardApi = new GitHubProjectBoardApi(http),
      prNum = new PullRequestNumber(99);

    const pr = await prApi.get(repo, prNum);
    assert.ok(pr.state instanceof ItemStateVo && pr.state.isValid());
    assert.ok(pr.title instanceof TextVo);
    assert.ok(pr.body instanceof BodyVo);
    assert.ok(pr.mergeable instanceof FlagVo && pr.mergeable.getValue());
    assert.ok(pr.mergeableState instanceof TextVo);

    const [file] = await prApi.listChangedFiles(repo, prNum);
    assert.ok(file.filename instanceof TextVo);
    assert.ok(
      file.additions instanceof CountVo && file.additions.getValue() === 5,
    );
    assert.ok(
      file.deletions instanceof CountVo && file.deletions.getValue() === 2,
    );

    const createdPr = await prApi.create(repo, {
      headBranch: new BranchName("feature/issue-10"),
      baseBranch: new BranchName("develop"),
      title: new TitleVo("feat"),
      body: new BodyVo("body"),
    });
    assert.ok(
      createdPr.created instanceof FlagVo && createdPr.created.getValue(),
    );
    assert.ok(createdPr.pullRequest?.htmlUrl instanceof TextVo);

    conflict = true;
    const conflictPr = await prApi.create(repo, {
      headBranch: new BranchName("feature/issue-10"),
      baseBranch: new BranchName("develop"),
      title: new TitleVo("feat"),
      body: new BodyVo("body"),
    });
    assert.equal(conflictPr.created.getValue(), false);
    assert.ok(conflictPr.conflictReason instanceof TextVo);

    const labels = await labelApi.listLabels(repo, prNum);
    assert.ok(labels.every((l) => l instanceof LabelName && l.isValid()));

    const board = await boardApi.resolveBoard({ repository: repo });
    assert.ok(board);
    assert.ok(
      board.id instanceof ValueObject && board.number instanceof CountVo,
    );
    assert.ok(board.fields[0]?.name instanceof TitleVo);
    assert.ok(board.fields[0]?.options[0]?.name instanceof TitleVo);

    const added = await boardApi.addItem(
      new TextVo("PVT_1"),
      new TextVo("I_10"),
    );
    assert.ok(added.added instanceof FlagVo && added.added.getValue());
    assert.ok(added.itemId instanceof TextVo);
  });
});
