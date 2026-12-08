import { existsSync, readFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import { DEFAULT_BASE_BRANCH } from "../../../core/entities/constants/index.ts";
import type { ClientEventPayloadDto } from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import { BranchName, RepositorySlug } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientRunContext } from "../interfaces/IClientRunContext.ts";

@injectable()
export class GitHubActionsRunContext implements IClientRunContext {
  constructor(
    @inject(DI_TYPES.ProcessEnv)
    private readonly env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  readEventPayload(): ClientEventPayloadDto | null {
    const p = (this.env.GITHUB_EVENT_PATH ?? "").trim();
    if (!p || !existsSync(p)) return null;
    try {
      const parsed = JSON.parse(readFileSync(p, "utf8"));
      return parsed && typeof parsed === "object"
        ? (parsed as ClientEventPayloadDto)
        : null;
    } catch {
      return null;
    }
  }

  repository(): RepositorySlug {
    return new RepositorySlug(this.env.GITHUB_REPOSITORY ?? "");
  }

  runUrl(repository: RepositorySlug = this.repository()): string {
    return `${this.env.GITHUB_SERVER_URL || "https://github.com"}/${repository.getValue()}/actions/runs/${this.env.GITHUB_RUN_ID || ""}`;
  }

  outputFilePath(): string | undefined {
    return this.env.GITHUB_OUTPUT;
  }

  async resolveDefaultBranch(
    repository: RepositorySlug,
    eventPayload?: ClientEventPayloadDto | null,
  ): Promise<BranchName> {
    const ev =
        eventPayload === undefined ? this.readEventPayload() : eventPayload,
      fromEvent = ev?.repository?.default_branch?.trim();
    if (fromEvent) return new BranchName(fromEvent);
    return new BranchName(
      (
        await this.http.rest<{ default_branch?: string }>(
          `/repos/${repository.getValue()}`,
        )
      ).default_branch || DEFAULT_BASE_BRANCH,
    );
  }
}
