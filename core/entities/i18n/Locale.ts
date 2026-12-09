export const SUPPORTED_LOCALES = ["ja", "en"] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: SupportedLocale = "ja";

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return value === "ja" || value === "en";
}

function parseExplicitLocale(explicit: unknown): SupportedLocale | null {
  if (typeof explicit !== "string") return null;
  const normalized = explicit.trim().toLowerCase();
  return isSupportedLocale(normalized) ? normalized : null;
}

function isJapaneseLanguage(rawLanguage: string): boolean {
  const lower = rawLanguage.toLowerCase();
  return (
    lower === "japanese" ||
    lower.startsWith("japanese ") ||
    lower.startsWith("japanese(") ||
    rawLanguage.includes("日本語") ||
    lower === "ja" ||
    /^ja[-_]/.test(lower)
  );
}

/**
 * Resolves the UI/template display locale (`"ja"` or `"en"`).
 * 1. Explicit `locale` (`"ja"` / `"en"`) takes precedence when valid.
 * 2. Otherwise derived from `language` (`Japanese` / `日本語` / `ja` / `ja-JP` -> `"ja"`, any other non-empty language -> `"en"`).
 * 3. Falls back to `DEFAULT_LOCALE` (`"ja"`) when both are omitted or blank.
 */
export function resolveLocale(
  explicit: unknown,
  language?: string | null,
): SupportedLocale {
  const parsedExplicit = parseExplicitLocale(explicit);
  if (parsedExplicit !== null) return parsedExplicit;

  const trimmedLanguage = typeof language === "string" ? language.trim() : "";
  if (!trimmedLanguage) return DEFAULT_LOCALE;

  return isJapaneseLanguage(trimmedLanguage) ? "ja" : "en";
}
