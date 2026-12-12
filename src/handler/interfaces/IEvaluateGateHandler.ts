import type {
  EvaluateGateContextDto,
  EvaluateGateResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface IEvaluateGateHandler {
  handle(
    context: EvaluateGateContextDto,
  ): Promise<LogicResult<EvaluateGateResultDto>>;
}
