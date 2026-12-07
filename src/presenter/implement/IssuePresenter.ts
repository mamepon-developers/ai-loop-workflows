import { inject, injectable } from "inversify";
import {
  LABEL_HUMAN_DECISION_REQUIRED,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  IGitHubHttpClient,
  ITemplateRenderer,
  TemplateVariables,
} from "../../../core/entities/utility/index.ts";
import type { RepositorySlug } from "../../../core/entities/vo/index.ts";
import { IssueNumber, LabelName } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  ChecklistItemDto,
  CreatedIssueDto,
  IIssuePresenter,
} from "../interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../interfaces/IKanbanPresenter.ts";

const strOf = (l: LabelName | string): string =>
    l instanceof LabelName ? l.getValue() : String(l),
  FENCE_RE = /^\s*(`{3,}|~{3,})/,
  UNCHECKED_RE = /^(\s*[-*]\s+)\[ \](\s+.+)$/;

@injectable()
export class IssuePresenter implements IIssuePresenter {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient) private readonly http: IGitHubHttpClient,
    @inject(DI_TYPES.TemplateRenderer) private readonly tpl: ITemplateRenderer,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
  ) {}

  renderSpecBody(variables: TemplateVariables): string {
    return this.tpl.renderMarkdownTemplate(
      "github/issue/spec-body.md",
      variables,
    );
  }
  renderReviewGateComment({
    pullRequestNumber,
    guardrail,
    verdict,
    aiReason,
  }: Parameters<IIssuePresenter["renderReviewGateComment"]>[0]): string {
    const violations =
      guardrail.violations.length > 0
        ? `\n**検出されたハード制約違反**:\n${guardrail.violations.map((v) => `- ${v}`).join("\n")}\n`
        : "";
    return this.tpl.renderMarkdownTemplate(
      "github/issue/review-gate-comment.md",
      {
        VERDICT_HEADER: verdict.verdictHeader,
        PR_NUMBER: pullRequestNumber.getValue(),
        CHANGED_FILES_COUNT: guardrail.changedFilesCount,
        TOTAL_LINES_CHANGED: guardrail.totalLinesChanged,
        HARD_GUARDRAIL_PASSED: String(verdict.hardPassed),
        AI_IMPACT: verdict.impact.getValue(),
        AI_SEVERITY: verdict.severity.getValue(),
        SPEC_ALIGNED: String(verdict.specAligned),
        AI_REASON: aiReason,
        VIOLATIONS_SECTION: violations,
        NEXT_STEP_GUIDE: verdict.nextStepGuide,
      },
    );
  }
  upsertPullRequestSection(issueBody: string, prUrl: string): string {
    const block = `${PR_SECTION_START_MARKER}\n## Pull Request\n- ${prUrl.trim()}\n${PR_SECTION_END_MARKER}`,
      cur = String(issueBody ?? ""),
      s = cur.indexOf(PR_SECTION_START_MARKER),
      e = cur.indexOf(PR_SECTION_END_MARKER);
    if (s !== -1 && e !== -1 && e > s) {
      const before = cur.slice(0, s),
        after = cur
          .slice(e + PR_SECTION_END_MARKER.length)
          .replace(/^\r?\n+/, "");
      return after ? `${before}${block}\n\n${after}` : `${before}${block}`;
    }
    const rest = cur.replace(/^\r?\n+/, "");
    return rest ? `${block}\n\n${rest}` : block;
  }
  extractUncheckedChecklist(markdown: string): readonly ChecklistItemDto[] {
    const lines = String(markdown ?? "").split(/\r?\n/),
      items: ChecklistItemDto[] = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (FENCE_RE.test(line)) {
        inFence = !inFence;
        continue;
      }
      const m = !inFence ? line.match(UNCHECKED_RE) : null;
      if (!m) continue;
      const indent = m[1].match(/^\s*/)?.[0].length ?? 0,
        details: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j];
        if (!next.trim() || FENCE_RE.test(next) || /^\s*#{1,6}\s+/.test(next))
          break;
        const lm = next.match(/^(\s*)[-*]\s+/),
          nextIndent = next.match(/^\s*/)?.[0].length ?? 0;
        if ((lm && lm[1].length <= indent) || (!lm && nextIndent <= indent))
          break;
        details.push(next.trim());
      }
      items.push({
        index: items.length,
        text: m[2].trim(),
        details: details.join("\n"),
      });
    }
    return items;
  }
  applyVerifiedChecklist(
    markdown: string,
    verifiedIndices: readonly number[],
  ): string {
    const set = new Set(verifiedIndices);
    if (set.size === 0) return String(markdown ?? "");
    let inFence = false,
      idx = 0;
    return String(markdown ?? "")
      .split("\n")
      .map((line) => {
        // CRLF 行の末尾 `\r` を分離して判定し、書き換え時に元の改行コードを保持する。
        const eol = line.endsWith("\r") ? "\r" : "",
          content = eol ? line.slice(0, -1) : line;
        if (FENCE_RE.test(content)) {
          inFence = !inFence;
          return line;
        }
        const m = !inFence ? content.match(UNCHECKED_RE) : null;
        return m ? (set.has(idx++) ? `${m[1]}[x]${m[2]}${eol}` : line) : line;
      })
      .join("\n");
  }
  formatProjectIntegrationPrLine(
    pr?: { readonly number: number; readonly htmlUrl?: string | null } | null,
  ): string {
    const url = String(pr?.htmlUrl ?? "").trim();
    return pr
      ? `統合 PR: ${url ? `[#${pr.number}](${url})` : `#${pr.number}`} ${PROJECT_INTEGRATION_PR_LINE_MARKER}`
      : `統合 PR: 未作成（全子 Issue が \`Release\` に到達した時点で自動作成されます） ${PROJECT_INTEGRATION_PR_LINE_MARKER}`;
  }
  upsertProjectIntegrationPrLine(
    body: string,
    pr?: { readonly number: number; readonly htmlUrl?: string | null } | null,
  ): string {
    const line = this.formatProjectIntegrationPrLine(pr),
      cur = String(body ?? ""),
      lines = cur.split("\n");
    let inFence = false,
      replaced = false;
    lines.forEach((raw, i) => {
      const l = raw.replace(/\r$/, "");
      if (FENCE_RE.test(l)) {
        inFence = !inFence;
        return;
      }
      if (
        !inFence &&
        !/^\s*>/.test(l) &&
        l.trimEnd().endsWith(PROJECT_INTEGRATION_PR_LINE_MARKER)
      ) {
        lines[i] = raw.endsWith("\r") ? `${line}\r` : line;
        replaced = true;
      }
    });
    if (replaced) return lines.join("\n");
    const eol = cur.includes("\r\n") ? "\r\n" : "\n",
      trimmed = cur.replace(/\s+$/, "");
    return trimmed ? `${trimmed}${eol}${eol}${line}${eol}` : `${line}${eol}`;
  }
  async postComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/comments`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }
  async postWaitComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    reason: string,
  ): Promise<void> {
    await this.addLabels(repository, issueNumber, [
      LABEL_HUMAN_DECISION_REQUIRED,
    ]);
    await this.postComment(
      repository,
      issueNumber,
      `⚠️ **人間の判断が必要なため \`Wait\` へ移動しました**\n\n${reason}`,
    );
  }
  async updateIssueBody(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ body }) },
    );
  }
  async closeIssue(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ state: "closed" }) },
    );
  }
  async createIssue(
    repository: RepositorySlug,
    {
      title,
      body = "",
      labels = [],
    }: {
      readonly title: string;
      readonly body?: string;
      readonly labels?: readonly (LabelName | string)[];
    },
  ): Promise<CreatedIssueDto> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    for (const l of names)
      await this.kanbanPresenter.ensureLabel(repository, l);
    const c = await this.http.rest<{
      id: number;
      node_id: string;
      number: number;
      html_url: string;
    }>(`/repos/${repository.getValue()}/issues`, {
      method: "POST",
      body: JSON.stringify({ title, body, labels: names }),
    });
    return {
      id: c.id,
      nodeId: c.node_id,
      issueNumber: new IssueNumber(c.number),
      htmlUrl: c.html_url,
    };
  }
  async addLabels(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    if (names.length === 0) return;
    for (const l of names)
      await this.kanbanPresenter.ensureLabel(repository, l);
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/labels`,
      { method: "POST", body: JSON.stringify({ labels: names }) },
    );
  }
  async linkSubIssue(
    repository: RepositorySlug,
    {
      parentIssueNumber,
      parentNodeId,
      childIssueNumber,
      childNodeId,
      childDatabaseId,
    }: Parameters<IIssuePresenter["linkSubIssue"]>[1],
  ): Promise<void> {
    const slug = repository.getValue(),
      pNode =
        parentNodeId ||
        (
          await this.http.rest<{ node_id: string }>(
            `/repos/${slug}/issues/${parentIssueNumber.getValue()}`,
          )
        ).node_id;
    let cNode = childNodeId,
      cDb = childDatabaseId;
    if (!cNode || typeof cDb !== "number") {
      const c = await this.http.rest<{ id: number; node_id: string }>(
        `/repos/${slug}/issues/${childIssueNumber.getValue()}`,
      );
      cNode = cNode || c.node_id;
      cDb = cDb ?? c.id;
    }
    try {
      await this.http.graphql(
        `mutation($parentId: ID!, $childId: ID!) { addSubIssue(input: { issueId: $parentId, subIssueId: $childId }) { issue { id } } }`,
        { parentId: pNode, childId: cNode },
        { "GraphQL-Features": "sub_issues" },
      );
    } catch {
      await this.http.rest(
        `/repos/${slug}/issues/${parentIssueNumber.getValue()}/sub_issues`,
        { method: "POST", body: JSON.stringify({ sub_issue_id: cDb }) },
      );
    }
  }
}
