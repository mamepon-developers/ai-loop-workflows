import type {
  ClientCreatedIssueDto,
  ClientCreateIssueInputDto,
  ClientIssueDto,
  ClientLinkSubIssueInputDto,
} from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface IClientIssueApi {
  getIssue(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueDto>;
  createComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  updateBody(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  close(repository: RepositorySlug, issueNumber: IssueNumber): Promise<void>;
  create(
    repository: RepositorySlug,
    input: ClientCreateIssueInputDto,
  ): Promise<ClientCreatedIssueDto>;
  linkSubIssue(
    repository: RepositorySlug,
    input: ClientLinkSubIssueInputDto,
  ): Promise<void>;
}
