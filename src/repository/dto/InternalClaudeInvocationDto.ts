import type { AnthropicConfigDto } from "../../../core/entities/dto/index.ts";
import type { TemplateVariables } from "../../../core/entities/utility/index.ts";

export type OidcConfigDto = AnthropicConfigDto["oidc"];
export type ResolvedAnthropicAuthDto =
  | { readonly mode: "oidc"; readonly oidc: OidcConfigDto }
  | { readonly mode: "api-key"; readonly apiKey: string };
export type PreparedClaudeAuthEnvDto = {
  readonly env: NodeJS.ProcessEnv;
  readonly cleanup: () => void;
};
export type ClaudeProcessRunOptionsDto = {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly inheritStdio: boolean;
};
export type ClaudeProcessResultDto = {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
};
export type ClaudeProcessRunnerFn = (
  command: string,
  args: readonly string[],
  options: ClaudeProcessRunOptionsDto,
) => Promise<ClaudeProcessResultDto>;

/** Lazily prepares the Claude Code CLI (install / PATH) right before the first invocation. */
export type ClaudeCliSetupFn = () => void;

export interface ClaudeInvocationRequestDto {
  readonly prompt?: string;
  readonly promptFileName?: string;
  readonly variables?: TemplateVariables;
  /** 利用可能ツールセット（`--tools`）。空文字はツール完全無効化（`--allowedTools` は付与しない）。 */
  readonly tools?: string;
  readonly allowedTools?: string;
  readonly maxTurns?: number;
  readonly maxBudgetUsd?: number | null;
  readonly model?: string;
  readonly effort?: string;
  readonly cwd?: string;
  readonly oidcConfig?: Partial<OidcConfigDto>;
}
