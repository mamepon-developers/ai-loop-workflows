#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type { IWorkflowRouter } from "../router/interfaces/IWorkflowRouter.ts";

const tsconfig = join(import.meta.dirname, "..", "..", "tsconfig.json");
if (process.env.TSX_TSCONFIG_PATH !== tsconfig) {
  process.exit(spawnSync(process.execPath, [...process.execArgv, import.meta.filename, ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, TSX_TSCONFIG_PATH: tsconfig } }).status ?? 1);
}
await import("reflect-metadata");
const [{ DI_TYPES }, { createContainer }] = await Promise.all([import("../DITypes.ts"), import("../di.config.ts")]);
const res = await createContainer(process.env).get<IWorkflowRouter>(DI_TYPES.WorkflowRouter).run("deploy-and-discover");
if (!res.success) { console.error(`[deploy-and-discover] ${res.message ?? res.code}`); process.exit(1); }
