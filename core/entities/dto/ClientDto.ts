import type { IssueNumber, LabelName } from "../vo/index.ts";

/** Tracker-agnostic open/closed state of an issue or pull request. */
export type ClientItemStateDto = "open" | "closed";

/** Input payload for creating a new issue via `IClientIssueApi.create`. */
export interface ClientCreateIssueInputDto {
  readonly title: string;
  readonly body?: string;
  readonly labels?: readonly (LabelName | string)[];
}

/** Newly created issue metadata returned by `IClientIssueApi.create`. */
export interface ClientCreatedIssueDto {
  readonly id: number;
  readonly nodeId: string;
  readonly issueNumber: IssueNumber;
  readonly htmlUrl: string;
}
