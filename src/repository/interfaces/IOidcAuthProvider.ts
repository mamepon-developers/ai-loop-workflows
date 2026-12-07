import type {
  OidcConfigDto,
  PreparedClaudeAuthEnvDto,
  ResolvedAnthropicAuthDto,
} from "../dto/InternalClaudeInvocationDto.ts";

export interface IOidcAuthProvider {
  resolveAuth(
    env?: NodeJS.ProcessEnv,
    configOidc?: Partial<OidcConfigDto>,
  ): ResolvedAnthropicAuthDto;
  hasConfiguredAuth(
    env?: NodeJS.ProcessEnv,
    configOidc?: Partial<OidcConfigDto>,
  ): boolean;
  fetchGitHubOidcToken(
    audience?: string,
    env?: NodeJS.ProcessEnv,
  ): Promise<string>;
  writeFederationProfile(baseDir: string, oidc: OidcConfigDto): string;
  prepareAuthEnv(
    configOidc?: Partial<OidcConfigDto>,
    baseEnv?: NodeJS.ProcessEnv,
  ): Promise<PreparedClaudeAuthEnvDto>;
}
