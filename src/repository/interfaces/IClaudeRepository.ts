import type { ClaudeInvocationRequestDto } from "../dto/InternalClaudeInvocationDto.ts";

export interface IClaudeRepository {
  extractJson<T = Record<string, unknown>>(rawStdout: string): T;
  runJson<T = Record<string, unknown>>(
    request: ClaudeInvocationRequestDto,
  ): Promise<T>;
  runAgent(request: ClaudeInvocationRequestDto): Promise<void>;
}
