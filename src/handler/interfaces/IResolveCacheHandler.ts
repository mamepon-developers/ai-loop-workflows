import type { CachePlanInputDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface ResolveCacheContextDto extends CachePlanInputDto {
  readonly outputFilePath?: string;
}

export interface IResolveCacheHandler {
  handle(
    context: ResolveCacheContextDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>>;
}
