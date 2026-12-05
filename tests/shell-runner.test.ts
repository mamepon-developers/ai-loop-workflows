import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeConfig } from "../src/core/config-loader.ts";
import { COREPACK_NPM_PACKAGE } from "../src/core/constants.ts";
import {
  buildPackageManagerSetupCommands,
  runQualityGates,
  setupPackageManagerAndDeps,
  usesCorepackPackageManager,
} from "../src/core/shell-runner.ts";

describe("shell-runner package manager & quality gate helpers", () => {
  it("usesCorepackPackageManager enables Corepack for pnpm/yarn and skips npm or empty", () => {
    assert.equal(usesCorepackPackageManager("pnpm@10.11.0"), true);
    assert.equal(usesCorepackPackageManager("pnpm"), true);
    assert.equal(usesCorepackPackageManager("yarn@4.5.0"), true);
    assert.equal(usesCorepackPackageManager("npm"), false);
    assert.equal(usesCorepackPackageManager("npm@10.9.0"), false);
    assert.equal(usesCorepackPackageManager(" NPM@11.0.0 "), false);
    assert.equal(usesCorepackPackageManager(""), false);
    assert.equal(usesCorepackPackageManager(undefined), false);
  });

  it("buildPackageManagerSetupCommands includes Corepack activation for pnpm", () => {
    const config = normalizeConfig({
      packageManager: "pnpm@10.11.0",
      commands: { install: "pnpm install --frozen-lockfile" },
    });
    assert.deepEqual(buildPackageManagerSetupCommands(config), [
      `npm install -g ${COREPACK_NPM_PACKAGE}`,
      "corepack enable",
      'corepack prepare "pnpm@10.11.0" --activate',
      "pnpm install --frozen-lockfile",
    ]);
  });

  it("buildPackageManagerSetupCommands skips Corepack when packageManager is npm", () => {
    const config = normalizeConfig({
      packageManager: "npm",
      commands: { install: "npm install" },
    });
    assert.deepEqual(buildPackageManagerSetupCommands(config), ["npm install"]);
  });

  it("setupPackageManagerAndDeps executes commands with COREPACK_ENABLE_DOWNLOAD_PROMPT=0", () => {
    const executed: Array<{ command: string; promptEnv?: string }> = [];
    const config = normalizeConfig({
      packageManager: "npm",
      commands: { install: "npm ci" },
    });

    setupPackageManagerAndDeps(config, (command, options) => {
      executed.push({
        command,
        promptEnv: options?.env?.COREPACK_ENABLE_DOWNLOAD_PROMPT,
      });
    });

    assert.deepEqual(executed, [{ command: "npm ci", promptEnv: "0" }]);
  });

  it("runQualityGates skips empty gate commands and runs configured ones in order", () => {
    const executed: string[] = [];
    const config = normalizeConfig({
      commands: {
        lint: "",
        typecheck: "npm run typecheck",
        build: "",
        test: "npm test",
      },
    });

    runQualityGates(config, (command) => {
      executed.push(command);
    });

    assert.deepEqual(executed, ["npm run typecheck", "npm test"]);
  });
});
