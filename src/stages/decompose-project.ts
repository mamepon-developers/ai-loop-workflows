#!/usr/bin/env node
import { ensureEngineTsconfig } from "../../core/entities/utility/Paths.ts";
import type { IWorkflowRouter } from "../router/interfaces/IWorkflowRouter.ts";

ensureEngineTsconfig(import.meta.filename);
await import("reflect-metadata");
const [{ DI_TYPES }, { createContainer }] = await Promise.all([
  import("../DITypes.ts"),
  import("../di.config.ts"),
]);
const res = await createContainer(process.env)
  .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
  .run("decompose-project");
if (!res.success) {
  console.error(`[decompose-project] ${res.message ?? res.code}`);
  process.exit(1);
}
