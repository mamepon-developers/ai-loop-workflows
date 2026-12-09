import { ValueObject } from "./ValueObject.ts";

export const KANBAN_STATUS_VALUES = [
  "project",
  "backlog",
  "ready",
  "inprogress",
  "inreview",
  "release",
  "wait",
  "done",
] as const;
export type KanbanStatusValue = (typeof KANBAN_STATUS_VALUES)[number];

export const RISK_LEVEL_VALUES = ["Low", "Medium", "High"] as const;
export type RiskLevelValue = (typeof RISK_LEVEL_VALUES)[number];

export const DISPLAY_LOCALE_VALUES = [
  "ja",
  "en",
  "zh-CN",
  "zh-TW",
  "es",
  "fr",
  "de",
  "ko",
  "pt",
] as const;
export type DisplayLocaleValue = (typeof DISPLAY_LOCALE_VALUES)[number];

function includes<V extends string>(
  values: readonly V[],
  value: unknown,
): value is V {
  return (
    typeof value === "string" && (values as readonly string[]).includes(value)
  );
}

/** One of the 8 kanban statuses. */
export class KanbanStatus extends ValueObject<KanbanStatusValue> {
  static readonly Project = new KanbanStatus("project");
  static readonly Backlog = new KanbanStatus("backlog");
  static readonly Ready = new KanbanStatus("ready");
  static readonly InProgress = new KanbanStatus("inprogress");
  static readonly InReview = new KanbanStatus("inreview");
  static readonly Release = new KanbanStatus("release");
  static readonly Wait = new KanbanStatus("wait");
  static readonly Done = new KanbanStatus("done");

  protected validator(value: KanbanStatusValue): boolean {
    return includes(KANBAN_STATUS_VALUES, value);
  }
}

/** Risk impact level. */
export class RiskImpact extends ValueObject<RiskLevelValue> {
  static readonly Low = new RiskImpact("Low");
  static readonly Medium = new RiskImpact("Medium");
  static readonly High = new RiskImpact("High");

  protected validator(value: RiskLevelValue): boolean {
    return includes(RISK_LEVEL_VALUES, value);
  }
}

/** Risk severity level. */
export class RiskSeverity extends ValueObject<RiskLevelValue> {
  static readonly Low = new RiskSeverity("Low");
  static readonly Medium = new RiskSeverity("Medium");
  static readonly High = new RiskSeverity("High");

  protected validator(value: RiskLevelValue): boolean {
    return includes(RISK_LEVEL_VALUES, value);
  }
}

/** Display locale (one of `DISPLAY_LOCALE_VALUES`). */
export class DisplayLocale extends ValueObject<DisplayLocaleValue> {
  static readonly Ja = new DisplayLocale("ja");
  static readonly En = new DisplayLocale("en");

  constructor(value: DisplayLocaleValue) {
    if (!includes(DISPLAY_LOCALE_VALUES, value)) {
      throw new RangeError(`Invalid DisplayLocale: ${String(value)}`);
    }
    super(value);
  }

  private static readonly cache = new Map<DisplayLocaleValue, DisplayLocale>([
    ["ja", DisplayLocale.Ja],
    ["en", DisplayLocale.En],
  ]);

  static from(raw: unknown): DisplayLocale {
    if (!includes(DISPLAY_LOCALE_VALUES, raw)) {
      throw new RangeError(`Invalid DisplayLocale: ${String(raw)}`);
    }
    let instance = DisplayLocale.cache.get(raw);
    if (!instance) {
      instance = new DisplayLocale(raw);
      DisplayLocale.cache.set(raw, instance);
    }
    return instance;
  }

  protected validator(value: DisplayLocaleValue): boolean {
    return includes(DISPLAY_LOCALE_VALUES, value);
  }
}
