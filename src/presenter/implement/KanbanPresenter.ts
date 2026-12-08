import { inject, injectable } from "inversify";
import {
  DEFAULT_FALLBACK_LABEL_COLOR,
  GITHUB_MAX_PER_PAGE,
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  MAX_BOARD_ITEMS_PAGES,
  PROJECT_ITEM_RESEARCH_ATTEMPTS,
  PROJECT_ITEM_RESEARCH_BACKOFF_MS,
  PROJECT_V2_FIELDS_QUERY_LIMIT,
  REPO_PROJECTS_V2_QUERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import type { BoardConfigDto } from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import type {
  IssueNumber,
  KanbanStatus,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
import { LabelName } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  IKanbanPresenter,
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
} from "../interfaces/IKanbanPresenter.ts";

type ProjectV2Node = {
  id: string;
  number: number;
  closed?: boolean;
  fields: {
    nodes: Array<{
      id?: string;
      name?: string;
      options?: Array<{ id: string; name: string }>;
    } | null>;
  };
};
const strOf = (l: LabelName | string): string =>
    l instanceof LabelName ? l.getValue() : String(l),
  normKey = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, "");
const BOARD_FRAGMENT = `id number closed fields(first: ${PROJECT_V2_FIELDS_QUERY_LIMIT}) { nodes { ... on ProjectV2SingleSelectField { id name options { id name } } } }`;

@injectable()
export class KanbanPresenter implements IKanbanPresenter {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient) private readonly http: IGitHubHttpClient,
  ) {}

  /** 再検索バックオフ用の待機関数（テストでは差し替えて待機を省略できる）。 */
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  async ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
  ): Promise<void> {
    const repo = repository.getValue(),
      name = strOf(label).trim();
    try {
      await this.http.rest(`/repos/${repo}/labels/${encodeURIComponent(name)}`);
    } catch {
      const color = LABEL_COLORS[name] ?? DEFAULT_FALLBACK_LABEL_COLOR,
        description = LABEL_DESCRIPTIONS[name];
      await this.http
        .rest(`/repos/${repo}/labels`, {
          method: "POST",
          body: JSON.stringify({
            name,
            color,
            ...(description ? { description } : {}),
          }),
        })
        .catch(() => {});
    }
  }

  private async applyExclusiveLabel(
    repo: RepositorySlug,
    issueNumber: IssueNumber,
    current: readonly string[],
    prefix: string,
    target: string,
  ): Promise<void> {
    const slug = repo.getValue(),
      num = issueNumber.getValue(),
      targetLower = target.toLowerCase();
    if (!current.some((l) => l.toLowerCase() === targetLower)) {
      // 既に Issue に付与済みならラベルの存在は確定しているため ensureLabel を省略する。
      await this.ensureLabel(repo, target);
      await this.http.rest(`/repos/${slug}/issues/${num}/labels`, {
        method: "POST",
        body: JSON.stringify({ labels: [target] }),
      });
    }
    for (const stale of current.filter(
      (l) =>
        l.toLowerCase().startsWith(prefix) && l.toLowerCase() !== targetLower,
    ))
      await this.http
        .rest(
          `/repos/${slug}/issues/${num}/labels/${encodeURIComponent(stale)}`,
          { method: "DELETE" },
        )
        .catch(() => {});
  }

  private async resolveBoard(
    repo: string,
    board: BoardConfigDto,
    overrideNum?: number | null,
  ): Promise<ProjectV2Node | null> {
    const [repoOwner, repoName] = repo.split("/"),
      target = overrideNum ?? board.projectNumber ?? null;
    try {
      const res = await this.http.graphql<{
        repository?: { projectsV2?: { nodes?: Array<ProjectV2Node | null> } };
      }>(
        `query($o: String!, $n: String!) { repository(owner: $o, name: $n) { projectsV2(first: ${REPO_PROJECTS_V2_QUERY_LIMIT}) { nodes { ${BOARD_FRAGMENT} } } } }`,
        { o: repoOwner, n: repoName },
      );
      const open = (res?.repository?.projectsV2?.nodes ?? []).filter(
        (p): p is ProjectV2Node => Boolean(p && !p.closed),
      );
      if (target) {
        const hit = open.find((p) => p.number === target);
        if (hit) return hit;
      } else if (open.length > 0) return open[0];
    } catch {
      /* fallback */
    }
    if (!target) return null;
    const owner = board.owner || repoOwner,
      u = await this.http
        .graphql<{ user?: { projectV2?: ProjectV2Node } }>(
          `query($o: String!, $num: Int!) { user(login: $o) { projectV2(number: $num) { ${BOARD_FRAGMENT} } } }`,
          { o: owner, num: target },
        )
        .catch(() => null);
    if (u?.user?.projectV2) return u.user.projectV2;
    return (
      (
        await this.http.graphql<{
          organization?: { projectV2?: ProjectV2Node };
        }>(
          `query($o: String!, $num: Int!) { organization(login: $o) { projectV2(number: $num) { ${BOARD_FRAGMENT} } } }`,
          { o: owner, num: target },
        )
      )?.organization?.projectV2 ?? null
    );
  }

  private async findProjectItemId(
    projectId: string,
    contentId: string,
    attempts: number,
  ): Promise<string | null> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0)
        await this.sleep(PROJECT_ITEM_RESEARCH_BACKOFF_MS * attempt);
      let cursor: string | null = null;
      for (let page = 0; page < MAX_BOARD_ITEMS_PAGES; page++) {
        const q: {
          node?: {
            projectItems?: {
              pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
              nodes?: Array<{
                id?: string;
                isArchived?: boolean;
                project?: { id?: string } | null;
              } | null>;
            };
          } | null;
        } = await this.http.graphql(
          `query($c: ID!, $cur: String) { node(id: $c) { ... on Issue { projectItems(first: ${GITHUB_MAX_PER_PAGE}, after: $cur, includeArchived: true) { pageInfo { hasNextPage endCursor } nodes { id isArchived project { id } } } } } }`,
          { c: contentId, cur: cursor },
        );
        const hit = (q?.node?.projectItems?.nodes ?? []).find(
          (n) => Boolean(n?.id) && n?.project?.id === projectId,
        );
        if (hit?.id) {
          if (hit.isArchived)
            await this.http
              .graphql(
                `mutation($projectId: ID!, $itemId: ID!) { unarchiveProjectV2Item(input: { projectId: $projectId, itemId: $itemId }) { item { id } } }`,
                { projectId, itemId: hit.id },
              )
              .catch((err) =>
                console.warn(
                  `[KanbanPresenter] unarchiveProjectV2Item failed (project=${projectId}, item=${hit.id}): ${String(err)}`,
                ),
              );
          return hit.id;
        }
        if (
          !q?.node?.projectItems?.pageInfo?.hasNextPage ||
          !q.node.projectItems.pageInfo.endCursor
        )
          break;
        cursor = q.node.projectItems.pageInfo.endCursor;
      }
    }
    return null;
  }

  private async ensureItemId(
    projectId: string,
    contentId: string,
  ): Promise<string> {
    const existing = await this.findProjectItemId(
      projectId,
      contentId,
      1,
    ).catch(() => null);
    if (existing) return existing;
    try {
      return (
        await this.http.graphql<{
          addProjectV2ItemById: { item: { id: string } };
        }>(
          `mutation($p: ID!, $c: ID!) { addProjectV2ItemById(input: { projectId: $p, contentId: $c }) { item { id } } }`,
          { p: projectId, c: contentId },
        )
      ).addProjectV2ItemById.item.id;
    } catch (err) {
      if (!/already exists/i.test(String(err))) throw err;
      const found = await this.findProjectItemId(
        projectId,
        contentId,
        PROJECT_ITEM_RESEARCH_ATTEMPTS,
      );
      if (found) return found;
      throw err;
    }
  }

  private async applyIssueLabels(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    current: readonly string[],
    status?: KanbanStatus | null,
    impact?: RiskImpact | null,
    severity?: RiskSeverity | null,
  ): Promise<void> {
    if (status)
      await this.applyExclusiveLabel(
        repository,
        issueNumber,
        current,
        LABEL_PREFIX_STATUS,
        `${LABEL_PREFIX_STATUS}${status.getValue()}`,
      );
    if (impact)
      await this.applyExclusiveLabel(
        repository,
        issueNumber,
        current,
        LABEL_PREFIX_IMPACT,
        `${LABEL_PREFIX_IMPACT}${impact.getValue().toLowerCase()}`,
      );
    if (severity)
      await this.applyExclusiveLabel(
        repository,
        issueNumber,
        current,
        LABEL_PREFIX_SEVERITY,
        `${LABEL_PREFIX_SEVERITY}${severity.getValue().toLowerCase()}`,
      );
  }

  private async fetchIssue(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<{ nodeId: string; labels: string[] }> {
    const issue = await this.http.rest<{
      node_id: string;
      labels?: Array<{ name?: string }>;
    }>(`/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`);
    return {
      nodeId: issue.node_id,
      labels: (issue.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
    };
  }

  async syncIssueLabels({
    repository,
    issueNumber,
    status,
    impact,
    severity,
  }: KanbanLabelSyncRequestDto): Promise<void> {
    if (!status && !impact && !severity) return;
    const issue = await this.fetchIssue(repository, issueNumber);
    await this.applyIssueLabels(
      repository,
      issueNumber,
      issue.labels,
      status,
      impact,
      severity,
    );
  }

  async syncIssueKanban({
    repository,
    issueNumber,
    board,
    projectNumberOverride,
    status,
    impact,
    severity,
  }: KanbanSyncRequestDto): Promise<{ readonly projectItemId: string | null }> {
    const slug = repository.getValue(),
      issue = await this.fetchIssue(repository, issueNumber);
    await this.applyIssueLabels(
      repository,
      issueNumber,
      issue.labels,
      status,
      impact,
      severity,
    );
    const project = await this.resolveBoard(slug, board, projectNumberOverride);
    if (!project) return { projectItemId: null };
    const itemId = await this.ensureItemId(project.id, issue.nodeId);
    for (const [fieldName, optVal] of [
      [board.fields.status, status ? board.statuses[status.getValue()] : ""],
      [board.fields.impact, impact ? impact.getValue() : ""],
      [board.fields.severity, severity ? severity.getValue() : ""],
    ] as const) {
      const field = optVal
          ? project.fields.nodes.find(
              (f) => f?.name && normKey(f.name) === normKey(fieldName),
            )
          : undefined,
        option = field?.options?.find(
          (o) => normKey(o.name) === normKey(optVal),
        );
      if (field?.id && option?.id)
        await this.http.graphql(
          `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) { updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }) { projectV2Item { id } } }`,
          {
            projectId: project.id,
            itemId,
            fieldId: field.id,
            optionId: option.id,
          },
        );
    }
    return { projectItemId: itemId };
  }
}
