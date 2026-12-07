import { spawn } from "node:child_process";
import type { AnthropicOidcConfig } from "../types/domain.ts";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_READONLY,
  MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS,
} from "./constants.ts";
import { prepareClaudeAuthEnv } from "./oidc-auth.ts";

export interface ClaudeInvokeOptions {
  prompt: string;
  allowedTools?: string;
  maxTurns?: number;
  cwd?: string;
  oidcConfig?: Partial<AnthropicOidcConfig>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Returns the Claude Code CLI result envelope (`{"type":"result",...}`).
 * Some CLI versions emit an event array, in which case the last `result` event is used.
 */
function findResultEnvelope(outer: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(outer)) {
    for (let i = outer.length - 1; i >= 0; i--) {
      const event: unknown = outer[i];
      if (isPlainObject(event) && event.type === "result") return event;
    }
    return undefined;
  }
  return isPlainObject(outer) && outer.type === "result" ? outer : undefined;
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
  let outer: unknown;
  try {
    outer = JSON.parse(trimmed);
  } catch {
    // Raw output is text containing JSON
    outer = undefined;
  }

  const envelope = findResultEnvelope(outer);
  if (envelope) {
    const subtype = typeof envelope.subtype === "string" ? envelope.subtype : "unknown";
    if (envelope.is_error === true) {
      const resultPreview =
        typeof envelope.result === "string"
          ? envelope.result.slice(0, MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS)
          : "";
      throw new Error(`Claude Code reported an error (subtype: ${subtype}): ${resultPreview}`);
    }
    if (typeof envelope.result !== "string") {
      throw new Error(`Claude Code envelope did not contain a string result (subtype: ${subtype})`);
    }
    candidate = envelope.result.trim();
  } else if (isPlainObject(outer)) {
    // The model emitted a plain JSON object directly (not a CLI envelope).
    return outer as T;
  }

  const stripped = candidate
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      `Failed to locate JSON object in model output: ${stripped.slice(0, MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS)}`,
    );
  }

  try {
    return JSON.parse(stripped.slice(start, end + 1)) as T;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to parse JSON object in model output: ${reason}: ${stripped.slice(start, start + MAX_MODEL_OUTPUT_ERROR_PREVIEW_CHARS)}`,
      { cause: err },
    );
  }
}

function spawnAsync(
  command: string,
  args: string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    inheritStdio: boolean;
  },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: options.inheritStdio ? "inherit" : ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    if (!options.inheritStdio) {
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
      });
    }

    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

export async function runClaudeJson<T = Record<string, unknown>>({
  prompt,
  allowedTools = CLAUDE_TOOLS_READONLY,
  maxTurns = CLAUDE_MAX_TURNS.DEFAULT_JSON,
  cwd = process.cwd(),
  oidcConfig,
}: ClaudeInvokeOptions): Promise<T> {
  const auth = await prepareClaudeAuthEnv(oidcConfig);
  try {
    const res = await spawnAsync(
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
      { cwd, env: auth.env, inheritStdio: false },
    );

    if (res.code !== 0) {
      throw new Error(
        `Claude Code CLI failed (exit ${res.code}): ${res.stderr || res.stdout}`,
      );
    }

    return extractJsonFromModelOutput<T>(res.stdout);
  } finally {
    auth.cleanup();
  }
}

export async function runClaudeAgent({
  prompt,
  allowedTools = CLAUDE_TOOLS_AGENT_WRITE,
  maxTurns = CLAUDE_MAX_TURNS.IMPLEMENTER,
  cwd = process.cwd(),
  oidcConfig,
}: ClaudeInvokeOptions): Promise<void> {
  const auth = await prepareClaudeAuthEnv(oidcConfig);
  try {
    const res = await spawnAsync(
      "claude",
      [
        "-p",
        prompt,
        "--allowedTools",
        allowedTools,
        "--max-turns",
        String(maxTurns),
      ],
      { cwd, env: auth.env, inheritStdio: true },
    );

    if (res.code !== 0) {
      throw new Error(
        `Claude Code implementation agent exited with code ${res.code}`,
      );
    }
  } finally {
    auth.cleanup();
  }
}
