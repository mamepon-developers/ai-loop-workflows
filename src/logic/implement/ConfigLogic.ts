import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_ROLE_KEYS,
  type ClaudeRoleKey,
  DEFAULT_AI_LABEL,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  DEFAULT_NODE_VERSION,
  DEFAULT_OUTPUT_LANGUAGE,
  DEFAULT_PACKAGE_MANAGER,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN,
  DEFAULT_PROTECTED_GLOBS,
} from "../../../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  AnthropicEffortsConfigDto,
  AnthropicMaxBudgetUsdConfigDto,
  AnthropicModelsConfigDto,
  BranchPatternsDto,
  GuardrailsConfigDto,
  PullRequestTemplatesDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  localeToLanguageName,
  parseLocaleAlias,
  resolveLocale,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import { DisplayLocale, LabelName } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";
import type {
  IConfigLogic,
  PromptRepoConfigDto,
} from "../interfaces/IConfigLogic.ts";

export const DEFAULT_RISK_MATRIX_DTO: RiskMatrixDto = {
  Low: { Low: true, Medium: true, High: false },
  Medium: { Low: true, Medium: false, High: false },
  High: { Low: false, Medium: false, High: false },
};

/** Gate 3 専用の既定リスクマトリクス（Low×Low のみ許可）。 */
export const DEFAULT_GATE3_RISK_MATRIX_DTO: RiskMatrixDto = {
  Low: { Low: true, Medium: false, High: false },
  Medium: { Low: false, Medium: false, High: false },
  High: { Low: false, Medium: false, High: false },
};

const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const rec = (v: unknown): Readonly<Record<string, unknown>> =>
  isRec(v) ? v : {};
const str = (v: unknown, fb: string): string =>
  typeof v === "string" ? v : fb;
const trimmed = (v: unknown, fb: string): string =>
  typeof v === "string" ? v.trim() || fb : fb;
const bool = (v: unknown, fb: boolean): boolean =>
  typeof v === "boolean" ? v : fb;
const strArr = (v: unknown, fb: readonly string[]): readonly string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : fb;
const parseIntOpt = (v: unknown): number | undefined => {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== ""
        ? Number(v.trim())
        : Number.NaN;
  return Number.isInteger(n) ? n : undefined;
};
// 正の整数（または正の整数を表す数値文字列）のみ受け付け、それ以外は null（自動検出）にフォールバックする
const positiveNumberOrNull = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
};

const positiveIntOrNull = (v: unknown): number | null => {
  const n = parseIntOpt(v);
  return n !== undefined && n >= 1 ? n : null;
};
const parseMaxLimit = (
  v: unknown,
): { valid: true; value: number | null } | { valid: false } => {
  if (v === null) return { valid: true, value: null };
  const n = parseIntOpt(v);
  return n !== undefined && n >= 0
    ? { valid: true, value: n === 0 ? null : n }
    : { valid: false };
};
// 0 は無制限（null）、不正値（文字列・負数等）は既定値へフォールバックする
const gate3Limit = (v: unknown, defaultLimit: number): number | null => {
  const p = parseMaxLimit(v);
  return p.valid ? p.value : defaultLimit;
};
const resolveGateLimits = (
  g1RawVal: unknown,
  g2RawVal: unknown,
  legacyRawVal: unknown,
  defaultLimit: number,
): { gate1: number | null; gate2: number | null } => {
  const g2Parsed = parseMaxLimit(g2RawVal),
    legParsed = parseMaxLimit(legacyRawVal),
    g2Max = g2Parsed.valid
      ? g2Parsed.value
      : legParsed.valid
        ? legParsed.value
        : defaultLimit,
    g1Parsed = parseMaxLimit(g1RawVal),
    rawG1 = g1Parsed.valid ? g1Parsed.value : g2Max,
    g1Max = g2Max !== null && (rawG1 === null || rawG1 > g2Max) ? g2Max : rawG1;
  return { gate1: g1Max, gate2: g2Max };
};

@injectable()
export class ConfigLogic implements IConfigLogic {
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
  ) {}

  parseConfigJson(
    text: string,
    sourcePath: string,
  ): Readonly<Record<string, unknown>> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e: unknown) {
      throw new Error(
        `Failed to parse config file "${sourcePath}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    if (!isRec(parsed))
      throw new Error(
        `Invalid config file "${sourcePath}": root must be a JSON object`,
      );
    return parsed;
  }

  normalizeRiskMatrix(
    raw?: Readonly<Record<string, unknown>>,
    defaults: RiskMatrixDto = DEFAULT_RISK_MATRIX_DTO,
  ): RiskMatrixDto {
    const s = rec(raw),
      row = (k: "Low" | "Medium" | "High") => ({
        Low: bool(rec(s[k]).Low, defaults[k].Low),
        Medium: bool(rec(s[k]).Medium, defaults[k].Medium),
        High: bool(rec(s[k]).High, defaults[k].High),
      });
    return { Low: row("Low"), Medium: row("Medium"), High: row("High") };
  }

  normalizeMaxReviewIterations(raw: unknown): number {
    const n =
      typeof raw === "number"
        ? raw
        : typeof raw === "string" && raw.trim() !== ""
          ? Number(raw.trim())
          : Number.NaN;
    return Number.isInteger(n) && n >= 1 ? n : DEFAULT_MAX_REVIEW_ITERATIONS;
  }

  normalizeGuardrails(
    raw?: Readonly<Record<string, unknown>>,
  ): GuardrailsConfigDto {
    const s = rec(raw),
      g1 = rec(s.gate1),
      g2 = rec(s.gate2),
      g3 = rec(s.gate3),
      files = resolveGateLimits(
        g1.maxChangedFiles,
        g2.maxChangedFiles,
        s.maxChangedFiles,
        DEFAULT_MAX_CHANGED_FILES,
      ),
      lines = resolveGateLimits(
        g1.maxChangedLines,
        g2.maxChangedLines,
        s.maxChangedLines,
        DEFAULT_MAX_CHANGED_LINES,
      ),
      topMatrix = this.normalizeRiskMatrix(rec(s.riskMatrix));
    return {
      riskMatrix: topMatrix,
      gate1: {
        enabled: bool(g1.enabled, true),
        riskMatrix: this.normalizeRiskMatrix(rec(g1.riskMatrix), topMatrix),
        requireRiskLabels: bool(g1.requireRiskLabels, true),
        maxChangedFiles: files.gate1,
        maxChangedLines: lines.gate1,
      },
      gate2: {
        enabled: bool(g2.enabled, true),
        riskMatrix: this.normalizeRiskMatrix(rec(g2.riskMatrix), topMatrix),
        checkRiskMatrix: bool(g2.checkRiskMatrix, true),
        checkSpecAlignment: bool(g2.checkSpecAlignment, true),
        maxChangedFiles: files.gate2,
        maxChangedLines: lines.gate2,
      },
      gate3: {
        enabled: bool(g3.enabled, false),
        riskMatrix: this.normalizeRiskMatrix(
          rec(g3.riskMatrix),
          DEFAULT_GATE3_RISK_MATRIX_DTO,
        ),
        maxChangedFiles: gate3Limit(
          g3.maxChangedFiles,
          DEFAULT_MAX_CHANGED_FILES,
        ),
        maxChangedLines: gate3Limit(
          g3.maxChangedLines,
          DEFAULT_MAX_CHANGED_LINES,
        ),
      },
      maxChangedFiles: files.gate2,
      maxChangedLines: lines.gate2,
      maxReviewIterations: this.normalizeMaxReviewIterations(
        s.maxReviewIterations,
      ),
      autoRebaseOnConflict: bool(
        s.autoRebaseOnConflict,
        DEFAULT_AUTO_REBASE_ON_CONFLICT,
      ),
      protectedGlobs: strArr(s.protectedGlobs, [...DEFAULT_PROTECTED_GLOBS]),
      forbidTestDeletion: bool(s.forbidTestDeletion, true),
    };
  }

  normalizeOutputLanguage(raw: unknown): string {
    const parsed = parseLocaleAlias(raw);
    return parsed !== null
      ? localeToLanguageName(parsed)
      : trimmed(raw, DEFAULT_OUTPUT_LANGUAGE);
  }

  normalizeLocale(explicit: unknown, language?: string): SupportedLocale {
    return resolveLocale(explicit, language);
  }

  resolveDisplayLocale(language?: unknown): DisplayLocale {
    const normalizedLanguage = this.normalizeOutputLanguage(language);
    return DisplayLocale.from(resolveLocale(undefined, normalizedLanguage));
  }

  normalizeBranches(
    raw?: Readonly<Record<string, unknown>>,
  ): BranchPatternsDto {
    const s = rec(raw),
      projectBase = this.branchLogic.normalizePattern(
        s.projectBase,
        DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
      ),
      issue = this.branchLogic.normalizePattern(
        s.issue,
        DEFAULT_ISSUE_BRANCH_PATTERN,
      );
    return {
      projectBase,
      issue,
      childIssue: this.branchLogic.normalizePattern(s.childIssue, issue),
    };
  }

  normalizeTemplatePath(raw: unknown): string {
    const t = typeof raw === "string" ? raw.trim() : "";
    return !t ||
      /^[\\/]/.test(t) ||
      /^[A-Za-z]:/.test(t) ||
      t.split(/[\\/]/).includes("..")
      ? ""
      : t;
  }

  normalizePullRequest(
    raw?: Readonly<Record<string, unknown>>,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): PullRequestTemplatesDto {
    const s = rec(raw),
      tpl = (v: unknown, def: string) => ({
        titleTemplate: trimmed(rec(v).titleTemplate, def),
        bodyTemplatePath: this.normalizeTemplatePath(rec(v).bodyTemplatePath),
      }),
      defaultProjectTitle =
        locale !== "ja"
          ? DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN
          : DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE;
    return {
      issue: tpl(s.issue, DEFAULT_ISSUE_PR_TITLE_TEMPLATE),
      projectIntegration: tpl(s.projectIntegration, defaultProjectTitle),
    };
  }

  private normalizeAnthropicModels(
    raw?: Readonly<Record<string, unknown>>,
  ): AnthropicModelsConfigDto {
    const s = rec(raw);
    const out = {} as Record<ClaudeRoleKey, string>;
    for (const role of CLAUDE_ROLE_KEYS) {
      out[role] = trimmed(s[role], CLAUDE_DEFAULT_MODELS[role]);
    }
    return out;
  }

  private normalizeAnthropicEfforts(
    raw?: Readonly<Record<string, unknown>>,
  ): AnthropicEffortsConfigDto {
    const s = rec(raw);
    const out = {} as Record<ClaudeRoleKey, string>;
    for (const role of CLAUDE_ROLE_KEYS) {
      out[role] = typeof s[role] === "string" ? s[role].trim() : "";
    }
    return out;
  }

  /** 数値（全ロール共通）またはロール別オブジェクトを正規化する。不正値・0以下は null。 */
  private normalizeAnthropicMaxBudgetUsd(
    raw: unknown,
  ): AnthropicMaxBudgetUsdConfigDto {
    const out = {} as Record<ClaudeRoleKey, number | null>;
    const perRole = typeof raw === "object" && raw !== null ? rec(raw) : null;
    for (const role of CLAUDE_ROLE_KEYS) {
      out[role] = positiveNumberOrNull(perRole ? perRole[role] : raw);
    }
    return out;
  }

  normalizeIssueKeyPrefix(raw: unknown): string {
    if (typeof raw !== "string") return "";
    const v = raw.trim().replace(/-+$/, "");
    return /^[A-Za-z][A-Za-z0-9_]*$/.test(v) ? v : "";
  }

  normalizeConfig(
    raw: Readonly<Record<string, unknown>> = {},
  ): AiLoopConfigDto {
    const s = rec(raw),
      language = this.normalizeOutputLanguage(s.language),
      // 統合キー `language` から表示ロケールを導出し、有効な旧キー `locale`（非推奨）があれば優先する
      locale = this.normalizeLocale(s.locale, language),
      anth = rec(s.anthropic),
      oidc = rec(anth.oidc),
      b = rec(s.board),
      f = rec(b.fields),
      st = rec(b.statuses),
      c = rec(s.commands),
      l = rec(s.loop),
      mb = l.maxOpenAiBacklogIssues;
    return {
      aiLabel: new LabelName(trimmed(s.aiLabel, DEFAULT_AI_LABEL)),
      language,
      issueKeyPrefix: this.normalizeIssueKeyPrefix(s.issueKeyPrefix),
      locale,
      anthropic: {
        oidc: {
          federationRuleId: str(oidc.federationRuleId, ""),
          organizationId: str(oidc.organizationId, ""),
          serviceAccountId: str(oidc.serviceAccountId, ""),
          workspaceId: str(oidc.workspaceId, ""),
          audience: trimmed(oidc.audience, "https://api.anthropic.com"),
        },
        models: this.normalizeAnthropicModels(rec(anth.models)),
        efforts: this.normalizeAnthropicEfforts(rec(anth.efforts)),
        maxBudgetUsd: this.normalizeAnthropicMaxBudgetUsd(anth.maxBudgetUsd),
      },
      board: {
        owner: str(b.owner, ""),
        projectNumber: positiveIntOrNull(b.projectNumber),
        fields: {
          status: trimmed(f.status, "Status"),
          impact: trimmed(f.impact, "Impact"),
          severity: trimmed(f.severity, "Severity"),
        },
        statuses: {
          project: trimmed(st.project, "Project"),
          backlog: trimmed(st.backlog, "Backlog"),
          ready: trimmed(st.ready, "Ready"),
          inprogress: trimmed(st.inprogress, "InProgress"),
          inreview: trimmed(st.inreview, "InReview"),
          release: trimmed(st.release, "Release"),
          done: trimmed(st.done, "Done"),
          wait: trimmed(st.wait, "Wait"),
        },
      },
      nodeVersion: trimmed(s.nodeVersion, DEFAULT_NODE_VERSION),
      packageManager: trimmed(s.packageManager, DEFAULT_PACKAGE_MANAGER),
      commands: {
        install: str(c.install, "pnpm install --frozen-lockfile"),
        lint: str(c.lint, "pnpm lint"),
        typecheck: str(c.typecheck, "pnpm typecheck"),
        build: str(c.build, "pnpm build"),
        test: str(c.test, "pnpm test"),
        smokeTest: str(c.smokeTest, ""),
      },
      guardrails: this.normalizeGuardrails(rec(s.guardrails)),
      reviewers: strArr(s.reviewers, []),
      loop: {
        enabled: bool(l.enabled, true),
        maxOpenAiBacklogIssues:
          typeof mb === "number" && Number.isInteger(mb) && mb >= 0
            ? mb
            : DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
        discoverOnPush: bool(l.discoverOnPush, true),
        focusAreas: strArr(l.focusAreas, []),
      },
      branches: this.normalizeBranches(rec(s.branches)),
      pullRequest: this.normalizePullRequest(rec(s.pullRequest), locale),
    };
  }

  buildPromptConfig(config: AiLoopConfigDto): PromptRepoConfigDto {
    const aiLabel =
      typeof config.aiLabel === "string"
        ? config.aiLabel
        : config.aiLabel.getValue();
    return {
      aiLabel,
      language: config.language,
      commands: config.commands,
      guardrails: config.guardrails,
      loop: {
        focusAreas: config.loop?.focusAreas ?? [],
      },
    };
  }

  buildPromptRepoConfigJson(config: AiLoopConfigDto): string {
    const aiLabel =
      typeof config.aiLabel === "string"
        ? config.aiLabel
        : config.aiLabel.getValue();
    return JSON.stringify({
      aiLabel,
      language: config.language,
      commands: config.commands,
      guardrails: config.guardrails,
    });
  }
}
