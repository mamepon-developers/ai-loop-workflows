import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container, inject, injectable } from "inversify";
import { loadRepoConfig } from "./helpers/di-policy-adapters.ts";

const REPO_ROOT = join(import.meta.dirname, "..");

interface IGreetingRepository {
  fetchPrefix(): string;
}

interface IGreetingHandler {
  greet(target: string): string;
}

const TEST_TYPES = {
  GreetingRepository: Symbol.for("Test.GreetingRepository"),
  GreetingHandler: Symbol.for("Test.GreetingHandler"),
} as const;

@injectable()
class GreetingRepositoryImpl implements IGreetingRepository {
  fetchPrefix(): string {
    return "Hello";
  }
}

@injectable()
class GreetingHandler implements IGreetingHandler {
  @inject(TEST_TYPES.GreetingRepository)
  private readonly repo!: IGreetingRepository;

  greet(target: string): string {
    return `${this.repo.fetchPrefix()}, ${target}!`;
  }
}

describe("Issue #153 runtime foundation (InversifyJS + tsx + branch config)", () => {
  it("resolves @injectable() / @inject() classes via Inversify Container", () => {
    const container = new Container();
    container
      .bind<IGreetingRepository>(TEST_TYPES.GreetingRepository)
      .to(GreetingRepositoryImpl)
      .inSingletonScope();
    container
      .bind<IGreetingHandler>(TEST_TYPES.GreetingHandler)
      .to(GreetingHandler)
      .inSingletonScope();

    const handler = container.get<IGreetingHandler>(TEST_TYPES.GreetingHandler);
    assert.equal(handler.greet("ai-loop-workflows"), "Hello, ai-loop-workflows!");
  });

  it("configures feature/base-issue-* and feature/issue-* in .github/ai-loop.config.json", () => {
    const config = loadRepoConfig(join(REPO_ROOT, ".github", "ai-loop.config.json"));
    assert.deepEqual(config.branches, {
      projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
      issue: "feature/issue-{{ISSUE_NUMBER}}",
      childIssue: "feature/issue-{{ISSUE_NUMBER}}",
    });
  });

  it("enables decorator metadata and core/**/*.ts in tsconfig.json", () => {
    const tsconfig = JSON.parse(
      readFileSync(join(REPO_ROOT, "tsconfig.json"), "utf8"),
    ) as {
      compilerOptions: Record<string, unknown>;
      include: string[];
    };
    assert.equal(tsconfig.compilerOptions.experimentalDecorators, true);
    assert.equal(tsconfig.compilerOptions.emitDecoratorMetadata, true);
    assert.equal("erasableSyntaxOnly" in tsconfig.compilerOptions, false);
    assert.ok(tsconfig.include.includes("core/**/*.ts"));
  });

  it("installs engine dependencies and invokes tsx across all 9 reusable-*.yml workflows", () => {
    const workflowsDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(workflowsDir)
      .filter((f) => f.startsWith("reusable-") && f.endsWith(".yml"))
      .sort();
    assert.equal(reusableFiles.length, 9);

    for (const file of reusableFiles) {
      const content = readFileSync(join(workflowsDir, file), "utf8");
      assert.match(
        content,
        /Install AI Loop Engine Dependencies/,
        `${file} must install engine dependencies`,
      );
      assert.match(
        content,
        /node_modules\/\.bin\/tsx/,
        `${file} must execute stages via tsx`,
      );
    }
  });
});
