import { inject, injectable } from "inversify";
import type {
  ClientCreatedIssueDto,
  ClientCreateIssueInputDto,
} from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import {
  IssueNumber,
  LabelName,
  type RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientIssueApi } from "../interfaces/IClientIssueApi.ts";

const strOf = (l: LabelName | string): string =>
  l instanceof LabelName ? l.getValue() : String(l);

@injectable()
export class GitHubIssueApi implements IClientIssueApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  async createComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}/comments`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
  }

  async updateBody(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ body }) },
    );
  }

  async close(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<void> {
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${issueNumber.getValue()}`,
      { method: "PATCH", body: JSON.stringify({ state: "closed" }) },
    );
  }

  async create(
    repository: RepositorySlug,
    { title, body = "", labels = [] }: ClientCreateIssueInputDto,
  ): Promise<ClientCreatedIssueDto> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    const created = await this.http.rest<{
      id: number;
      node_id: string;
      number: number;
      html_url: string;
    }>(`/repos/${repository.getValue()}/issues`, {
      method: "POST",
      body: JSON.stringify({ title, body, labels: names }),
    });
    return {
      id: created.id,
      nodeId: created.node_id,
      issueNumber: new IssueNumber(created.number),
      htmlUrl: created.html_url,
    };
  }
}
