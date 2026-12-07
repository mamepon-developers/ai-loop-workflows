import { appendFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import { DI_TYPES } from "../../DITypes.ts";
import type { IActionOutputPresenter } from "../interfaces/IActionOutputPresenter.ts";

@injectable()
export class ActionOutputPresenter implements IActionOutputPresenter {
  constructor(
    @inject(DI_TYPES.ActionOutputPath)
    @optional()
    private readonly defaultOutputPath?: string,
  ) {}
  formatOutputs(outputs: Readonly<Record<string, string>>): string {
    const e = Object.entries(outputs);
    return e.length === 0
      ? ""
      : `${e.map(([k, v]) => (v.includes("\n") ? `${k}<<__AI_LOOP_EOF__\n${v}\n__AI_LOOP_EOF__` : `${k}=${v}`)).join("\n")}\n`;
  }
  writeOutputs(
    outputs: Readonly<Record<string, string>>,
    outputFilePath?: string,
  ): void {
    const t = (
        outputFilePath ??
        this.defaultOutputPath ??
        process.env.GITHUB_OUTPUT ??
        ""
      ).trim(),
      f = this.formatOutputs(outputs);
    if (t && f) appendFileSync(t, f, "utf8");
  }
}
