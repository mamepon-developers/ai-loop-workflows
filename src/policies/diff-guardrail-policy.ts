import { normalizeGuardrailsConfig } from "../core/config-loader.ts";
import type {
  DiffFileStat,
  GuardrailEvaluationResult,
  PartialAiLoopConfig,
  PartialGuardrailsConfig,
} from "../types/domain.ts";

export function globToRegExp(glob: string): RegExp {
  let regex = "^";
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 3;
          continue;
        }
        regex += ".*";
        i += 2;
        continue;
      }
      regex += "[^/]*";
      i += 1;
      continue;
    }
    if (ch === "?") {
      regex += "[^/]";
      i += 1;
      continue;
    }
    if ("\\^$+?.()|{}[]".includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
    i += 1;
  }
  regex += "$";
  return new RegExp(regex);
}

export function matchesAnyGlob(filePath: string, globs: string[]): string[] {
  const normalized = filePath.replace(/^\/+/, "");
  return globs.filter((g) => globToRegExp(g).test(normalized));
}

/**
 * `git diff --numstat` のリネーム表記をリネーム後の完全なパスへ展開する。
 * - `prefix/{old => new}/suffix` → `prefix/new/suffix`（`//` は正規化）
 * - `old => new`（波括弧なし）→ `new`
 * - それ以外はそのまま返す。
 */
function resolveRenamedPath(path: string): string {
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(path);
  if (braced) {
    const [, prefix, , newPart, suffix] = braced;
    return `${prefix}${newPart}${suffix}`
      .replace(/\/{2,}/g, "/")
      .replace(/^\//, "");
  }
  const arrowIndex = path.indexOf(" => ");
  if (arrowIndex !== -1) {
    return path.slice(arrowIndex + " => ".length);
  }
  return path;
}

export function parseNumstat(numstatOutput: string): DiffFileStat[] {
  return String(numstatOutput ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [addedRaw, deletedRaw, ...pathParts] = line.split("\t");
      const filePath = resolveRenamedPath(pathParts.join("\t"));
      const added = addedRaw === "-" ? 0 : Number(addedRaw) || 0;
      const deleted = deletedRaw === "-" ? 0 : Number(deletedRaw) || 0;
      return { filePath, added, deleted };
    });
}

export function detectTestDeletions(rawDiffOutput: string): string[] {
  const violations: string[] = [];
  const fileBlocks = String(rawDiffOutput ?? "")
    .split(/^diff --git /m)
    .slice(1);

  for (const block of fileBlocks) {
    const headerLine = block.split("\n")[0] ?? "";
    const match = headerLine.match(/a\/(.+?) b\/(.+)/);
    const filePath = match ? match[2] : "";
    if (!/\.(test|spec)\.[cm]?[jt]sx?$/.test(filePath)) continue;

    if (/^deleted file mode /m.test(block)) {
      violations.push(`Deleted test file: ${filePath}`);
      continue;
    }

    let removedTestCases = 0;
    let addedTestCases = 0;
    for (const line of block.split("\n")) {
      if (line.startsWith("---") || line.startsWith("+++")) continue;
      if (line.startsWith("-") && /^\-\s*(it|test)\s*\(/.test(line)) {
        removedTestCases += 1;
      } else if (line.startsWith("+") && /^\+\s*(it|test)\s*\(/.test(line)) {
        addedTestCases += 1;
      }
    }

    if (removedTestCases > addedTestCases) {
      violations.push(
        `Existing test cases removed in ${filePath} (removed: ${removedTestCases}, added: ${addedTestCases})`,
      );
    }
  }

  return violations;
}

export interface EvaluateDiffGuardrailsInput {
  numstatOutput: string;
  rawDiffOutput?: string;
  config?: PartialAiLoopConfig | PartialGuardrailsConfig;
}

export function evaluateDiffGuardrails({
  numstatOutput,
  rawDiffOutput = "",
  config = {},
}: EvaluateDiffGuardrailsInput): GuardrailEvaluationResult {
  const partialGuardrails =
    "guardrails" in config && config.guardrails
      ? config.guardrails
      : (config as PartialGuardrailsConfig);

  const rules = normalizeGuardrailsConfig(partialGuardrails);

  const files = parseNumstat(numstatOutput);
  const changedFilesCount = files.length;
  const totalLinesChanged = files.reduce(
    (sum, f) => sum + f.added + f.deleted,
    0,
  );

  const violations: string[] = [];

  if (
    rules.maxChangedFiles !== null &&
    rules.maxChangedFiles > 0 &&
    changedFilesCount > rules.maxChangedFiles
  ) {
    violations.push(
      `Changed files (${changedFilesCount}) exceeds maxChangedFiles (${rules.maxChangedFiles}).`,
    );
  }

  const gate2MaxChangedLines = rules.gate2.maxChangedLines;
  if (
    gate2MaxChangedLines !== null &&
    gate2MaxChangedLines > 0 &&
    totalLinesChanged > gate2MaxChangedLines
  ) {
    violations.push(
      `Total changed lines (${totalLinesChanged}) exceeds gate2.maxChangedLines (${gate2MaxChangedLines}).`,
    );
  }

  for (const file of files) {
    const matchedGlobs = matchesAnyGlob(file.filePath, rules.protectedGlobs);
    if (matchedGlobs.length > 0) {
      violations.push(
        `Protected path modified: \`${file.filePath}\` (matched: ${matchedGlobs.join(", ")})`,
      );
    }
  }

  if (rules.forbidTestDeletion && rawDiffOutput) {
    violations.push(...detectTestDeletions(rawDiffOutput));
  }

  return {
    passed: violations.length === 0,
    changedFilesCount,
    totalLinesChanged,
    changedFiles: files.map((f) => f.filePath),
    violations,
  };
}
