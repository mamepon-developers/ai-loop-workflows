import { spawnSync } from "node:child_process";

export interface ClaudeInvokeOptions {
  prompt: string;
  allowedTools?: string;
  maxTurns?: number;
  cwd?: string;
}

/**
 * Extracts a structured JSON object from Claude Code `--output-format json` envelope
 * or plain/fenced text output.
 */
export function extractJsonFromModelOutput<T = Record<string, unknown>>(
  rawStdout: string,
): T {
  const trimmed = String(rawStdout ?? "").trim();
  if (!trimmed) {
    throw new Error("Claude Code returned empty output.");
  }

  let candidate = trimmed;
  try {
    const outer = JSON.parse(trimmed) as Record<string, unknown>;
    if (outer && typeof outer === "object" && typeof outer.result === "string") {
      candidate = outer.result.trim();
    } else if (outer && typeof outer === "object" && !Array.isArray(outer)) {
      return outer as T;
    }
  } catch {
    // Raw output is text containing JSON
  }

  const stripped = candidate
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      `Failed to locate JSON object in model output: ${stripped.slice(0, 300)}`,
    );
  }

  return JSON.parse(stripped.slice(start, end + 1)) as T;
}

export function runClaudeJson<T = Record<string, unknown>>({
  prompt,
  allowedTools = "Read,Glob,Grep",
  maxTurns = 12,
  cwd = process.cwd(),
}: ClaudeInvokeOptions): T {
  const proc = spawnSync(
    "claude",
    [
      "-p",
      prompt,
      "--allowedTools",
      allowedTools,
      "--max-turns",
      String(maxTurns),
      "--output-format",
      "json",
    ],
    {
      cwd,
      encoding: "utf8",
      maxBuffer: 25 * 1024 * 1024,
      env: process.env,
    },
  );

  if (proc.status !== 0) {
    throw new Error(
      `Claude Code CLI failed (exit ${proc.status}): ${proc.stderr || proc.stdout}`,
    );
  }

  return extractJsonFromModelOutput<T>(proc.stdout);
}

export function runClaudeAgent({
  prompt,
  allowedTools = "Read,Write,Edit,MultiEdit,Glob,Grep,Bash",
  maxTurns = 25,
  cwd = process.cwd(),
}: ClaudeInvokeOptions): void {
  const proc = spawnSync(
    "claude",
    [
      "-p",
      prompt,
      "--allowedTools",
      allowedTools,
      "--max-turns",
      String(maxTurns),
    ],
    {
      cwd,
      stdio: "inherit",
      env: process.env,
    },
  );

  if (proc.status !== 0) {
    throw new Error(
      `Claude Code implementation agent exited with code ${proc.status}`,
    );
  }
}
