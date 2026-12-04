import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AnthropicOidcConfig } from "../types/domain.ts";
import {
  DEFAULT_ANTHROPIC_OIDC_AUDIENCE,
  DEFAULT_ANTHROPIC_PROFILE_NAME,
  DEFAULT_TEMP_DIR,
  OIDC_ACCEPT_HEADER,
  OIDC_CONFIG_FINGERPRINT_HEX_LENGTH,
  OIDC_PROFILE_AUTH_TYPE,
  OIDC_PROFILE_SCHEMA_VERSION,
  OIDC_TOKEN_REFRESH_INTERVAL_MS,
  PRIVATE_DIR_MODE,
  PRIVATE_FILE_MODE,
} from "./constants.ts";

export interface ResolvedAnthropicAuth {
  mode: "oidc" | "api-key";
  oidc?: AnthropicOidcConfig;
  apiKey?: string;
}

export interface PreparedClaudeEnv {
  env: NodeJS.ProcessEnv;
  cleanup: () => void;
}

/**
 * Resolves Anthropic authentication credentials, preferring GitHub OIDC Workload Identity
 * Federation (`ANTHROPIC_FEDERATION_RULE_ID` + `ANTHROPIC_ORGANIZATION_ID` or `ai-loop.config.json`)
 * when configured and no explicit static `ANTHROPIC_API_KEY` overrides it.
 */
export function resolveAnthropicAuth(
  env: NodeJS.ProcessEnv = process.env,
  configOidc?: Partial<AnthropicOidcConfig>,
): ResolvedAnthropicAuth {
  const federationRuleId = (
    env.ANTHROPIC_FEDERATION_RULE_ID ??
    configOidc?.federationRuleId ??
    ""
  ).trim();
  const organizationId = (
    env.ANTHROPIC_ORGANIZATION_ID ??
    configOidc?.organizationId ??
    ""
  ).trim();
  const serviceAccountId = (
    env.ANTHROPIC_SERVICE_ACCOUNT_ID ??
    configOidc?.serviceAccountId ??
    ""
  ).trim();
  const workspaceId = (
    env.ANTHROPIC_WORKSPACE_ID ??
    configOidc?.workspaceId ??
    ""
  ).trim();
  const audience =
    (
      env.ANTHROPIC_OIDC_AUDIENCE ??
      configOidc?.audience ??
      DEFAULT_ANTHROPIC_OIDC_AUDIENCE
    ).trim() || DEFAULT_ANTHROPIC_OIDC_AUDIENCE;

  const apiKey = (env.ANTHROPIC_API_KEY ?? "").trim();

  if (federationRuleId && organizationId) {
    return {
      mode: "oidc",
      oidc: {
        federationRuleId,
        organizationId,
        serviceAccountId,
        workspaceId,
        audience,
      },
    };
  }

  if (apiKey) {
    return {
      mode: "api-key",
      apiKey,
    };
  }

  if (federationRuleId || organizationId) {
    throw new Error(
      "Anthropic OIDC Workload Identity Federation requires both ANTHROPIC_FEDERATION_RULE_ID and ANTHROPIC_ORGANIZATION_ID.",
    );
  }

  throw new Error(
    "No Anthropic authentication configured. Configure OIDC Workload Identity Federation (ANTHROPIC_FEDERATION_RULE_ID + ANTHROPIC_ORGANIZATION_ID with `id-token: write`) or set ANTHROPIC_API_KEY.",
  );
}

/**
 * Fetches a short-lived GitHub Actions OIDC JWT directly from the runner's ID token endpoint.
 */
export async function fetchGitHubOidcToken(
  audience: string = DEFAULT_ANTHROPIC_OIDC_AUDIENCE,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const requestUrl = (env.ACTIONS_ID_TOKEN_REQUEST_URL ?? "").trim();
  const requestToken = (env.ACTIONS_ID_TOKEN_REQUEST_TOKEN ?? "").trim();

  if (!requestUrl || !requestToken) {
    throw new Error(
      "GitHub Actions OIDC environment variables (ACTIONS_ID_TOKEN_REQUEST_URL / ACTIONS_ID_TOKEN_REQUEST_TOKEN) are missing. Ensure both caller and reusable workflows grant `permissions: { id-token: write }`.",
    );
  }

  const separator = requestUrl.includes("?") ? "&" : "?";
  const url = `${requestUrl}${separator}audience=${encodeURIComponent(audience)}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${requestToken}`,
      Accept: OIDC_ACCEPT_HEADER,
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Failed to fetch GitHub Actions OIDC token (${res.status}): ${body}`,
    );
  }

  const data = (await res.json()) as { value?: string };
  const token = (data.value ?? "").trim();
  if (!token) {
    throw new Error("GitHub Actions OIDC endpoint returned an empty token.");
  }

  // Mask raw JWT in GitHub Actions logs
  if (env.GITHUB_ACTIONS === "true") {
    process.stdout.write(`::add-mask::${token}\n`);
  }

  return token;
}

export function writeOidcFederationProfile(
  baseDir: string,
  oidc: AnthropicOidcConfig,
): string {
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        oidc.federationRuleId,
        oidc.organizationId,
        oidc.serviceAccountId,
        oidc.workspaceId,
        oidc.audience,
      ]),
    )
    .digest("hex")
    .slice(0, OIDC_CONFIG_FINGERPRINT_HEX_LENGTH);

  const configDir = join(baseDir, `config-${fingerprint}`);
  mkdirSync(join(configDir, "configs"), {
    recursive: true,
    mode: PRIVATE_DIR_MODE,
  });
  writeFileSync(
    join(configDir, "configs", "default.json"),
    JSON.stringify(
      {
        version: OIDC_PROFILE_SCHEMA_VERSION,
        authentication: { type: OIDC_PROFILE_AUTH_TYPE },
      },
      null,
      2,
    ),
    { mode: PRIVATE_FILE_MODE },
  );
  return configDir;
}

/**
 * Prepares the child environment for spawning the `claude` CLI using either
 * keyless OIDC Workload Identity Federation (with periodic JWT refresh) or API key fallback.
 */
export async function prepareClaudeAuthEnv(
  configOidc?: Partial<AnthropicOidcConfig>,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Promise<PreparedClaudeEnv> {
  const resolved = resolveAnthropicAuth(baseEnv, configOidc);
  const childEnv: NodeJS.ProcessEnv = { ...baseEnv };

  if (resolved.mode === "api-key" && resolved.apiKey) {
    childEnv.ANTHROPIC_API_KEY = resolved.apiKey;
    return { env: childEnv, cleanup: () => {} };
  }

  const oidc = resolved.oidc!;
  // Ensure static key vars are unset so Claude Code CLI uses oidc_federation
  delete childEnv.ANTHROPIC_API_KEY;
  delete childEnv.CLAUDE_CODE_OAUTH_TOKEN;

  const tokenDir = join(
    baseEnv.RUNNER_TEMP || DEFAULT_TEMP_DIR,
    `claude-workload-identity-${process.pid}-${Date.now()}`,
  );
  const tokenFile = join(tokenDir, "identity-token");

  const writeToken = async (): Promise<void> => {
    const jwt = await fetchGitHubOidcToken(oidc.audience, baseEnv);
    mkdirSync(tokenDir, { recursive: true, mode: PRIVATE_DIR_MODE });
    writeFileSync(tokenFile, jwt, { mode: PRIVATE_FILE_MODE });
  };

  await writeToken();

  childEnv.ANTHROPIC_FEDERATION_RULE_ID = oidc.federationRuleId;
  childEnv.ANTHROPIC_ORGANIZATION_ID = oidc.organizationId;
  if (oidc.serviceAccountId) {
    childEnv.ANTHROPIC_SERVICE_ACCOUNT_ID = oidc.serviceAccountId;
  }
  if (oidc.workspaceId) {
    childEnv.ANTHROPIC_WORKSPACE_ID = oidc.workspaceId;
  }
  childEnv.ANTHROPIC_IDENTITY_TOKEN_FILE = tokenFile;
  childEnv.ANTHROPIC_CONFIG_DIR = writeOidcFederationProfile(tokenDir, oidc);
  childEnv.ANTHROPIC_PROFILE = DEFAULT_ANTHROPIC_PROFILE_NAME;

  const timer = setInterval(() => {
    writeToken().catch((err) => {
      console.warn("[oidc-auth] Failed to refresh GitHub OIDC token:", err);
    });
  }, OIDC_TOKEN_REFRESH_INTERVAL_MS);
  timer.unref();

  return {
    env: childEnv,
    cleanup: () => {
      clearInterval(timer);
      rmSync(tokenDir, { recursive: true, force: true });
    },
  };
}
