import { injectable } from "inversify";
import {
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_PROTECTED_GLOBS,
} from "../../../core/entities/constants/index.ts";
import type { GuardrailEvaluationDto } from "../../../core/entities/dto/index.ts";
import type {
  DiffFileStatDto,
  EvaluateDiffGuardrailsInputDto,
  IDiffGuardrailLogic,
} from "../interfaces/IDiffGuardrailLogic.ts";

function unquoteCPath(path: string): string {
  const t = path.trim();
  const inner =
    t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
  if (!inner.includes("\\")) return inner;
  const bytes: number[] = [];
  const simple: Record<string, number> = {
    n: 10,
    t: 9,
    r: 13,
    '"': 34,
    "\\": 92,
  };
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c !== "\\") {
      bytes.push(...Buffer.from(c, "utf8"));
      continue;
    }
    const oct = /^[0-7]{3}/.exec(inner.slice(i + 1));
    if (oct) {
      bytes.push(Number.parseInt(oct[0], 8));
      i += 3;
    } else if (inner[i + 1] in simple) {
      bytes.push(simple[inner[i + 1]]);
      i += 1;
    } else bytes.push(92);
  }
  return Buffer.from(bytes).toString("utf8");
}

/** クォート解除・`./` 除去・重複スラッシュ圧縮・`..` 解決を行い比較用に正規化する */
export function normalizeGuardPath(path: string): string {
  const out: string[] = [];
  for (const seg of unquoteCPath(path).replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

function resolveRenamedPath(path: string): string {
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(path);
  if (braced)
    return `${braced[1]}${braced[3]}${braced[4]}`
      .replace(/\/{2,}/g, "/")
      .replace(/^\//, "");
  const idx = path.indexOf(" => ");
  return idx !== -1 ? path.slice(idx + 4) : path;
}

function resolveRenameSourcePath(path: string): string | null {
  const braced = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(path);
  if (braced)
    return `${braced[1]}${braced[2]}${braced[4]}`
      .replace(/\/{2,}/g, "/")
      .replace(/^\//, "");
  const idx = path.indexOf(" => ");
  return idx !== -1 ? path.slice(0, idx) : null;
}

function isTestFilePath(path: string): boolean {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
}

function extractRenameSourcePaths(numstatOutput: string): (string | null)[] {
  return String(numstatOutput ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) =>
      resolveRenameSourcePath(line.split("\t").slice(2).join("\t")),
    );
}

@injectable()
export class DiffGuardrailLogic implements IDiffGuardrailLogic {
  globToRegExp(glob: string): RegExp {
    let rx = "^";
    for (let i = 0; i < glob.length; ) {
      const ch = glob[i];
      if (ch === "*") {
        const dbl = glob[i + 1] === "*",
          slash = dbl && glob[i + 2] === "/";
        rx += slash ? "(?:.*/)?" : dbl ? ".*" : "[^/]*";
        i += slash ? 3 : dbl ? 2 : 1;
      } else {
        rx +=
          ch === "?" ? "[^/]" : "\\^$+?.()|{}[]".includes(ch) ? `\\${ch}` : ch;
        i += 1;
      }
    }
    return new RegExp(`${rx}$`);
  }

  matchesAnyGlob(
    filePath: string,
    globs: readonly string[],
  ): readonly string[] {
    const clean = normalizeGuardPath(filePath);
    // 大文字小文字を区別しない FS（macOS/Windows）での回避を防ぐため case-insensitive で照合する
    return globs.filter((g) =>
      new RegExp(this.globToRegExp(g).source, "i").test(clean),
    );
  }

  parseNumstat(numstatOutput: string): readonly DiffFileStatDto[] {
    return String(numstatOutput ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [a, d, ...rest] = line.split("\t");
        return {
          filePath: normalizeGuardPath(resolveRenamedPath(rest.join("\t"))),
          added: a === "-" ? 0 : Number(a) || 0,
          deleted: d === "-" ? 0 : Number(d) || 0,
        };
      });
  }

  detectTestDeletions(rawDiffOutput: string): readonly string[] {
    const violations: string[] = [];
    for (const block of String(rawDiffOutput ?? "")
      .split(/^diff --git /m)
      .slice(1)) {
      const header = (block.split("\n")[0] ?? "").match(/a\/(.+?) b\/(.+)/);
      const oldPath =
        block.match(/^rename from (.+)$/m)?.[1] ?? header?.[1] ?? "";
      const filePath =
        block.match(/^rename to (.+)$/m)?.[1] ?? header?.[2] ?? "";
      if (
        oldPath !== filePath &&
        isTestFilePath(oldPath) &&
        !isTestFilePath(filePath)
      ) {
        violations.push(
          `Deleted test file: ${oldPath} (renamed to ${filePath})`,
        );
        continue;
      }
      if (!isTestFilePath(filePath)) continue;
      if (/^deleted file mode /m.test(block)) {
        violations.push(`Deleted test file: ${filePath}`);
        continue;
      }
      let removed = 0,
        added = 0;
      for (const line of block.split("\n")) {
        if (line.startsWith("---") || line.startsWith("+++")) continue;
        if (/^-\s*(it|test)\s*\(/.test(line)) removed += 1;
        else if (/^\+\s*(it|test)\s*\(/.test(line)) added += 1;
      }
      if (removed > added)
        violations.push(
          `Existing test cases removed in ${filePath} (removed: ${removed}, added: ${added})`,
        );
    }
    return violations;
  }

  evaluate({
    numstatOutput,
    rawDiffOutput = "",
    guardrails = {},
  }: EvaluateDiffGuardrailsInputDto): GuardrailEvaluationDto {
    const maxFiles =
      guardrails.gate2?.maxChangedFiles !== undefined
        ? guardrails.gate2.maxChangedFiles
        : guardrails.maxChangedFiles !== undefined
          ? guardrails.maxChangedFiles
          : DEFAULT_MAX_CHANGED_FILES;
    const maxLines =
      guardrails.gate2?.maxChangedLines !== undefined
        ? guardrails.gate2.maxChangedLines
        : guardrails.maxChangedLines !== undefined
          ? guardrails.maxChangedLines
          : DEFAULT_MAX_CHANGED_LINES;
    const globs = Array.isArray(guardrails.protectedGlobs)
      ? guardrails.protectedGlobs
      : DEFAULT_PROTECTED_GLOBS;
    const files = this.parseNumstat(numstatOutput);
    const totalLinesChanged = files.reduce(
      (s, f) => s + f.added + f.deleted,
      0,
    );
    const violations: string[] = [];

    if (maxFiles !== null && maxFiles > 0 && files.length > maxFiles)
      violations.push(
        `Changed files (${files.length}) exceeds gate2.maxChangedFiles (${maxFiles}).`,
      );
    if (maxLines !== null && maxLines > 0 && totalLinesChanged > maxLines)
      violations.push(
        `Total changed lines (${totalLinesChanged}) exceeds gate2.maxChangedLines (${maxLines}).`,
      );
    const sourcePaths = extractRenameSourcePaths(numstatOutput);
    files.forEach((f, i) => {
      const m = this.matchesAnyGlob(f.filePath, globs);
      if (m.length > 0) {
        violations.push(
          `Protected path modified: \`${f.filePath}\` (matched: ${m.join(", ")})`,
        );
        return;
      }
      const oldPath = sourcePaths[i];
      if (!oldPath) return;
      const om = this.matchesAnyGlob(oldPath, globs);
      if (om.length > 0)
        violations.push(
          `Protected path modified: \`${oldPath}\` (renamed to \`${f.filePath}\`, matched: ${om.join(", ")})`,
        );
    });
    if (
      /^(?:new file mode|new mode|old mode|index \S+) ?.*120000/m.test(
        rawDiffOutput,
      )
    )
      violations.push(
        "Symbolic link added or changed (mode 120000) is not allowed.",
      );
    if ((guardrails.forbidTestDeletion ?? true) && rawDiffOutput)
      violations.push(...this.detectTestDeletions(rawDiffOutput));
    return {
      passed: violations.length === 0,
      changedFilesCount: files.length,
      totalLinesChanged,
      changedFiles: files.map((f) => f.filePath),
      violations,
    };
  }
}
