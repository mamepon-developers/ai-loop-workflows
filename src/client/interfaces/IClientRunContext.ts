import type { ClientEventPayloadDto } from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface IClientRunContext {
  readEventPayload(): ClientEventPayloadDto | null;
  repository(): RepositorySlug;
  runUrl(repository?: RepositorySlug): string;
  outputFilePath(): string | undefined;
  resolveDefaultBranch(
    repository: RepositorySlug,
    eventPayload?: ClientEventPayloadDto | null,
  ): Promise<BranchName>;
}
