import "reflect-metadata";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container, injectable } from "inversify";
import type { ITemplateRenderer } from "../core/entities/utility/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import type {
  ClaudeProcessRunnerFn,
  OidcConfigDto,
  PreparedClaudeAuthEnvDto,
  ResolvedAnthropicAuthDto,
} from "../src/repository/dto/InternalClaudeInvocationDto.ts";
import { ClaudeRepositoryImpl } from "../src/repository/implement/ClaudeRepositoryImpl.ts";
import { OidcAuthProviderImpl } from "../src/repository/implement/OidcAuthProviderImpl.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../src/repository/interfaces/IOidcAuthProvider.ts";

describe("Repository layer (IOidcAuthProvider + IClaudeRepository)", () => {
  it("keeps src/repository/ free of router / handler / presenter / logic / legacy dependencies", () => {
    const repoRoot = join(import.meta.dirname, "..", "src", "repository");
    for (const sub of ["dto", "interfaces", "implement"]) {
      for (const file of readdirSync(join(repoRoot, sub))) {
        const src = readFileSync(join(repoRoot, sub, file), "utf8");
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(router|handler|presenter|logic|stages|policies|types)\//,
          file,
        );
      }
    }
    const implSrc = readFileSync(
      join(repoRoot, "implement", "ClaudeRepositoryImpl.ts"),
      "utf8",
    );
    assert.doesNotMatch(
      implSrc,
      /OidcAuthProviderImpl/,
      "ClaudeRepositoryImpl must not import concrete OidcAuthProviderImpl",
    );
  });

  it("resolves OidcAuthProviderImpl via Inversify and handles OIDC / ANTHROPIC_API_KEY fallback & profile writing", async () => {
    const c = new Container();
    c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider)
      .to(OidcAuthProviderImpl)
      .inSingletonScope();
    const oidc = c.get<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider);

    const resolvedOidc = oidc.resolveAuth({
      ANTHROPIC_FEDERATION_RULE_ID: "fdrl_1",
      ANTHROPIC_ORGANIZATION_ID: "org_1",
    });
    assert.equal(resolvedOidc.mode, "oidc");
    if (resolvedOidc.mode === "oidc")
      assert.equal(resolvedOidc.oidc.audience, "https://api.anthropic.com");

    const resolvedKey = oidc.resolveAuth({ ANTHROPIC_API_KEY: "sk-ant-key" });
    assert.deepEqual(resolvedKey, { mode: "api-key", apiKey: "sk-ant-key" });
    assert.equal(
      oidc.hasConfiguredAuth({ ANTHROPIC_API_KEY: "sk-ant-key" }),
      true,
    );
    assert.equal(oidc.hasConfiguredAuth({}), false);
    assert.throws(
      () => oidc.resolveAuth({ ANTHROPIC_FEDERATION_RULE_ID: "fdrl_only" }),
      /requires both/,
    );

    const preparedKey = await oidc.prepareAuthEnv(undefined, {
      ANTHROPIC_API_KEY: "sk-ant-fallback",
    });
    assert.equal(preparedKey.env.ANTHROPIC_API_KEY, "sk-ant-fallback");
    preparedKey.cleanup();

    const dir = mkdtempSync(join(tmpdir(), "repo-oidc-"));
    try {
      const profileDir = oidc.writeFederationProfile(dir, {
        federationRuleId: "f",
        organizationId: "o",
        serviceAccountId: "s",
        workspaceId: "w",
        audience: "https://api.anthropic.com",
      });
      const profilePath = join(profileDir, "configs", "default.json");
      assert.equal(existsSync(profilePath), true);
      assert.deepEqual(JSON.parse(readFileSync(profilePath, "utf8")), {
        version: "1.0",
        authentication: { type: "oidc_federation" },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves ClaudeRepositoryImpl with mocked IOidcAuthProvider & processRunner for runJson and runAgent", async () => {
    let cleanedUp = 0;
    const calls: Array<{
      cmd: string;
      args: readonly string[];
      inheritStdio: boolean;
      token?: string;
    }> = [];

    @injectable()
    class MockOidcAuth implements IOidcAuthProvider {
      resolveAuth(): ResolvedAnthropicAuthDto {
        return { mode: "api-key", apiKey: "mock-key" };
      }
      hasConfiguredAuth(): boolean {
        return true;
      }
      async fetchGitHubOidcToken(): Promise<string> {
        return "jwt";
      }
      writeFederationProfile(baseDir: string, _o: OidcConfigDto): string {
        return baseDir;
      }
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnvDto> {
        return {
          env: { MOCK_TOKEN: "oidc-ok" },
          cleanup: () => {
            cleanedUp += 1;
          },
        };
      }
    }

    const fakeRunner: ClaudeProcessRunnerFn = async (cmd, args, opts) => {
      calls.push({
        cmd,
        args,
        inheritStdio: opts.inheritStdio,
        token: opts.env.MOCK_TOKEN,
      });
      const envelope = JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: '```json\n{"impact":"Low","ok":true}\n```',
      });
      return { code: 0, stdout: envelope, stderr: "" };
    };

    const c = new Container();
    c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider)
      .to(MockOidcAuth)
      .inSingletonScope();
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<ClaudeProcessRunnerFn>(DI_TYPES.ClaudeProcessRunner).toConstantValue(
      fakeRunner,
    );
    c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
      .to(ClaudeRepositoryImpl)
      .inSingletonScope();

    const repo = c.get<IClaudeRepository>(DI_TYPES.ClaudeRepository);
    const jsonRes = await repo.runJson<{ impact: string; ok: boolean }>({
      prompt: "Evaluate {{TARGET}}",
      variables: { TARGET: "issue-159" },
      maxTurns: 8,
    });
    assert.deepEqual(jsonRes, { impact: "Low", ok: true });
    assert.equal(calls[0]?.args[1], "Evaluate issue-159");
    assert.equal(calls[0]?.inheritStdio, false);
    assert.equal(calls[0]?.token, "oidc-ok");

    await repo.runAgent({
      promptFileName: "review-judge.md",
      variables: { OUTPUT_LANGUAGE: "Japanese" },
      maxTurns: 5,
    });
    assert.equal(calls[1]?.inheritStdio, true);
    assert.equal(cleanedUp, 2);

    assert.throws(
      () =>
        repo.extractJson(
          JSON.stringify({
            type: "result",
            subtype: "err",
            is_error: true,
            result: "boom",
          }),
        ),
      /Claude Code reported an error/,
    );
    assert.throws(() => repo.extractJson(""), /empty output/);
  });

  it("結果エンベロープのコスト・トークン情報を [claude-usage] 1 行で出力し、欠落時も結果に影響しない", () => {
    const repo = new ClaudeRepositoryImpl(
      {} as IOidcAuthProvider,
      new TemplateRenderer(),
    );
    const logs: string[] = [];
    const original = console.log;
    console.log = (...a: unknown[]) => {
      logs.push(a.join(" "));
    };
    try {
      const full = repo.extractJson(
        JSON.stringify({
          type: "result",
          result: '{"ok":true}',
          total_cost_usd: 0.0123,
          num_turns: 3,
          duration_ms: 4567,
          usage: {
            input_tokens: 10,
            output_tokens: 20,
            cache_read_input_tokens: 5,
          },
        }),
        "spec.md",
      );
      assert.deepEqual(full, { ok: true });
      assert.equal(logs.length, 1);
      assert.match(logs[0] ?? "", /^\[claude-usage\] prompt=spec\.md /);
      assert.match(logs[0] ?? "", /total_cost_usd=0\.0123/);
      assert.match(logs[0] ?? "", /num_turns=3/);
      assert.match(logs[0] ?? "", /duration_ms=4567/);
      assert.match(logs[0] ?? "", /cache_read_input_tokens=5/);

      logs.length = 0;
      const partial = repo.extractJson(
        JSON.stringify({ type: "result", result: '{"a":1}', usage: "bad" }),
      );
      assert.deepEqual(partial, { a: 1 });
      assert.equal(logs.length, 0);
    } finally {
      console.log = original;
    }
  });

  it("passes --model and --effort to runJson and runAgent only when non-empty", async () => {
    const recordedArgs: Array<readonly string[]> = [];

    @injectable()
    class StubOidcAuth implements IOidcAuthProvider {
      resolveAuth(): ResolvedAnthropicAuthDto {
        return { mode: "api-key", apiKey: "mock-key" };
      }
      hasConfiguredAuth(): boolean {
        return true;
      }
      async fetchGitHubOidcToken(): Promise<string> {
        return "jwt";
      }
      writeFederationProfile(baseDir: string, _o: OidcConfigDto): string {
        return baseDir;
      }
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnvDto> {
        return { env: {}, cleanup: () => {} };
      }
    }

    const fakeRunner: ClaudeProcessRunnerFn = async (_cmd, args) => {
      recordedArgs.push(args);
      return { code: 0, stdout: '{"ok":true}', stderr: "" };
    };

    const c = new Container();
    c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider)
      .to(StubOidcAuth)
      .inSingletonScope();
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<ClaudeProcessRunnerFn>(DI_TYPES.ClaudeProcessRunner).toConstantValue(
      fakeRunner,
    );
    c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
      .to(ClaudeRepositoryImpl)
      .inSingletonScope();

    const repo = c.get<IClaudeRepository>(DI_TYPES.ClaudeRepository);

    await repo.runJson({ prompt: "No tools", tools: "", maxTurns: 1 });
    assert.deepEqual(recordedArgs[0], [
      "-p",
      "No tools",
      "--tools",
      "",
      "--max-turns",
      "1",
      "--output-format",
      "json",
    ]);

    await repo.runJson({ prompt: "Strict", tools: "Read", maxTurns: 2 });
    assert.deepEqual(recordedArgs[1]?.slice(2, 6), [
      "--tools",
      "Read",
      "--allowedTools",
      "Read",
    ]);

    await repo.runJson({
      prompt: "Check JSON",
      allowedTools: "Read",
      maxTurns: 6,
      model: "  haiku  ",
      effort: " low ",
    });
    assert.deepEqual(recordedArgs[2], [
      "-p",
      "Check JSON",
      "--allowedTools",
      "Read",
      "--max-turns",
      "6",
      "--model",
      "haiku",
      "--effort",
      "low",
      "--output-format",
      "json",
    ]);

    await repo.runJson({
      prompt: "Check JSON default",
      allowedTools: "Read",
      maxTurns: 6,
      model: "   ",
      effort: "",
    });
    assert.deepEqual(recordedArgs[3], [
      "-p",
      "Check JSON default",
      "--allowedTools",
      "Read",
      "--max-turns",
      "6",
      "--output-format",
      "json",
    ]);

    await repo.runAgent({
      prompt: "Run agent",
      allowedTools: "Read,Edit",
      maxTurns: 10,
      model: "sonnet",
      effort: "high",
    });
    assert.deepEqual(recordedArgs[4], [
      "-p",
      "Run agent",
      "--allowedTools",
      "Read,Edit",
      "--max-turns",
      "10",
      "--model",
      "sonnet",
      "--effort",
      "high",
    ]);

    await repo.runAgent({
      prompt: "Run agent default",
      allowedTools: "Read,Edit",
      maxTurns: 10,
    });
    assert.deepEqual(recordedArgs[5], [
      "-p",
      "Run agent default",
      "--allowedTools",
      "Read,Edit",
      "--max-turns",
      "10",
    ]);
  });
  it("maxBudgetUsd が正の有限数のときのみ --max-budget-usd を付与し、予算超過エラーを明瞭に送出する", async () => {
    const recorded: (readonly string[])[] = [];
    let stdout = '{"ok":true}';
    let code: number | null = 0;
    const stubAuth = {
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnvDto> {
        return { env: {}, cleanup: () => {} };
      },
    } as unknown as IOidcAuthProvider;
    const runner: ClaudeProcessRunnerFn = async (_cmd, args) => {
      recorded.push(args);
      return { code, stdout, stderr: "" };
    };
    const repo = new ClaudeRepositoryImpl(
      stubAuth,
      new TemplateRenderer(),
      runner,
    );

    await repo.runJson({ prompt: "p", maxBudgetUsd: 1.5 });
    await repo.runAgent({ prompt: "p", maxBudgetUsd: 2 });
    await repo.runJson({ prompt: "p" });
    await repo.runJson({ prompt: "p", maxBudgetUsd: null });
    await repo.runAgent({ prompt: "p", maxBudgetUsd: 0 });
    const idx = (a: readonly string[]) => a.indexOf("--max-budget-usd");
    assert.equal(recorded[0]?.[idx(recorded[0]) + 1], "1.5");
    assert.equal(recorded[1]?.[idx(recorded[1]) + 1], "2");
    assert.equal(idx(recorded[2] ?? []), -1);
    assert.equal(idx(recorded[3] ?? []), -1);
    assert.equal(idx(recorded[4] ?? []), -1);

    stdout = JSON.stringify({
      type: "result",
      subtype: "error_max_budget_usd",
      is_error: true,
      result: "budget",
    });
    await assert.rejects(
      repo.runJson({ prompt: "p", maxBudgetUsd: 1 }),
      /budget limit.*error_max_budget_usd/,
    );
    code = 1;
    await assert.rejects(repo.runAgent({ prompt: "p", maxBudgetUsd: 1 }));
  });
});
