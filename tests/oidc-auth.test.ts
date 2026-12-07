import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  resolveAnthropicAuth,
  writeOidcFederationProfile,
} from "./helpers/di-policy-adapters.ts";

describe("oidc-auth workload identity resolution & profile writer", () => {
  it("resolves keyless OIDC federation from environment variables", () => {
    const res = resolveAnthropicAuth({
      ANTHROPIC_FEDERATION_RULE_ID: "fdrl_example123",
      ANTHROPIC_ORGANIZATION_ID: "00000000-0000-0000-0000-000000000000",
      ANTHROPIC_SERVICE_ACCOUNT_ID: "svac_example456",
      ANTHROPIC_WORKSPACE_ID: "wrkspc_example789",
    });

    assert.equal(res.mode, "oidc");
    assert.deepEqual(res.oidc, {
      federationRuleId: "fdrl_example123",
      organizationId: "00000000-0000-0000-0000-000000000000",
      serviceAccountId: "svac_example456",
      workspaceId: "wrkspc_example789",
      audience: "https://api.anthropic.com",
    });
  });

  it("falls back to config oidc or ANTHROPIC_API_KEY, and errors when unconfigured", () => {
    const fromConfig = resolveAnthropicAuth(
      {},
      {
        federationRuleId: "fdrl_cfg",
        organizationId: "org_cfg",
      },
    );
    assert.equal(fromConfig.mode, "oidc");
    assert.equal(fromConfig.oidc?.federationRuleId, "fdrl_cfg");

    const fromKey = resolveAnthropicAuth({ ANTHROPIC_API_KEY: "sk-ant-test" });
    assert.equal(fromKey.mode, "api-key");
    assert.equal(fromKey.apiKey, "sk-ant-test");

    assert.throws(
      () => resolveAnthropicAuth({ ANTHROPIC_FEDERATION_RULE_ID: "fdrl_only" }),
      /requires both ANTHROPIC_FEDERATION_RULE_ID and ANTHROPIC_ORGANIZATION_ID/,
    );

    assert.throws(
      () => resolveAnthropicAuth({}),
      /No Anthropic authentication configured/,
    );
  });

  it("writes an oidc_federation default profile compatible with Claude Code CLI", () => {
    const dir = mkdtempSync(join(tmpdir(), "oidc-test-"));
    try {
      const profileDir = writeOidcFederationProfile(dir, {
        federationRuleId: "fdrl_1",
        organizationId: "org_1",
        serviceAccountId: "svac_1",
        workspaceId: "wrkspc_1",
        audience: "https://api.anthropic.com",
      });
      const jsonPath = join(profileDir, "configs", "default.json");
      assert.equal(existsSync(jsonPath), true);
      const parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
      assert.deepEqual(parsed, {
        version: "1.0",
        authentication: { type: "oidc_federation" },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
