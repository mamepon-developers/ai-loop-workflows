import type { LogicResult } from "../../../core/entities/errors/index.ts";
export const WORKFLOW_STAGES = [
  "sync-kanban",
  "resolve-cache",
  "decompose-project",
  "write-spec",
  "implement",
  "evaluate-gate",
  "revise-pr",
  "promote-release",
  "auto-merge-gate3",
  "deploy-and-discover",
] as const;
export type WorkflowStageName = (typeof WORKFLOW_STAGES)[number];
export interface IWorkflowRouter {
  run(stage: WorkflowStageName | string): Promise<LogicResult<unknown>>;
}
