export const SUPPORTED_LOCALES = [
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

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: SupportedLocale = "ja";

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return (
    typeof value === "string" &&
    (SUPPORTED_LOCALES as readonly string[]).includes(value)
  );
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

/** コード前方一致（`^<code>([-_]|$)`）または自然言語名の完全一致で判定する別名表（判定順が優先順位）。 */
const LOCALE_ALIASES: ReadonlyArray<{
  readonly locale: Exclude<SupportedLocale, "ja">;
  readonly codes: readonly RegExp[];
  readonly names: readonly string[];
}> = [
  {
    // zh-CN の `zh` より先に判定する
    locale: "zh-TW",
    codes: [/^zh-hant(-|$)/, /^zh-(tw|hk|mo)(-|$)/],
    names: ["traditional chinese", "繁體中文", "繁体中文"],
  },
  {
    locale: "zh-CN",
    codes: [/^zh(-|$)/],
    names: ["chinese", "simplified chinese", "简体中文", "中文"],
  },
  { locale: "es", codes: [/^es(-|$)/], names: ["spanish", "español"] },
  { locale: "fr", codes: [/^fr(-|$)/], names: ["french", "français"] },
  { locale: "de", codes: [/^de(-|$)/], names: ["german", "deutsch"] },
  { locale: "ko", codes: [/^ko(-|$)/], names: ["korean", "한국어"] },
  { locale: "pt", codes: [/^pt(-|$)/], names: ["portuguese", "português"] },
  { locale: "en", codes: [/^en(-|$)/], names: ["english"] },
];

/**
 * ロケールコードまたは自然言語名の別名を正規ロケールへ解決する。
 * trim・大文字小文字の無視・`_` を `-` とみなして比較し、解決できなければ `null` を返す。
 */
export function parseLocaleAlias(raw: unknown): SupportedLocale | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().normalize("NFC");
  if (!trimmed) return null;
  if (isJapaneseLanguage(trimmed)) return "ja";

  const normalized = trimmed.toLowerCase().replace(/_/g, "-");
  for (const alias of LOCALE_ALIASES) {
    if (
      alias.codes.some((code) => code.test(normalized)) ||
      alias.names.includes(normalized)
    ) {
      return alias.locale;
    }
  }
  return null;
}

const LOCALE_LANGUAGE_NAMES: Readonly<Record<SupportedLocale, string>> = {
  ja: "Japanese",
  en: "English",
  "zh-CN": "Simplified Chinese",
  "zh-TW": "Traditional Chinese",
  es: "Spanish",
  fr: "French",
  de: "German",
  ko: "Korean",
  pt: "Portuguese",
};

/** 正規ロケールに対応する英語の自然言語名を返す（例: `zh-TW` -> `Traditional Chinese`）。 */
export function localeToLanguageName(locale: SupportedLocale): string {
  return LOCALE_LANGUAGE_NAMES[locale];
}

/**
 * Resolves the UI/template display locale.
 * 1. Explicit `locale` (any alias accepted by `parseLocaleAlias`) takes precedence when valid.
 * 2. Otherwise derived from `language` via `parseLocaleAlias`.
 * 3. Any other non-empty `language` -> `"en"`.
 * 4. Falls back to `DEFAULT_LOCALE` (`"ja"`) when both are omitted or blank.
 */
export function resolveLocale(
  explicit: unknown,
  language?: string | null,
): SupportedLocale {
  const parsedExplicit = parseLocaleAlias(explicit);
  if (parsedExplicit !== null) return parsedExplicit;

  const parsedLanguage = parseLocaleAlias(language);
  if (parsedLanguage !== null) return parsedLanguage;

  const trimmedLanguage = typeof language === "string" ? language.trim() : "";
  return trimmedLanguage ? "en" : DEFAULT_LOCALE;
}
