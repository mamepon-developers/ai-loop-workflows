import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { CachePlanInputDto } from "../../logic/interfaces/ICacheLogic.ts";

export interface ResolveCacheContextDto extends CachePlanInputDto {
  readonly outputFilePath?: string;
}

export interface IResolveCacheHandler {
  handle(
    context: ResolveCacheContextDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>>;
}
