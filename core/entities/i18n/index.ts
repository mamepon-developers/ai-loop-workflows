import {
  DEFAULT_LOCALE,
  isSupportedLocale,
  localeToLanguageName,
  parseLocaleAlias,
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "./Locale.ts";
import type { MessageCatalog } from "./MessageCatalog.ts";
import { deMessages } from "./messages/de.ts";
import { enMessages } from "./messages/en.ts";
import { esMessages } from "./messages/es.ts";
import { frMessages } from "./messages/fr.ts";
import { jaMessages } from "./messages/ja.ts";
import { ptMessages } from "./messages/pt.ts";
import { koMessages } from "./messages/ko.ts";
import { zhCNMessages } from "./messages/zh-CN.ts";
import { zhTWMessages } from "./messages/zh-TW.ts";
import { SECTION_HEADINGS, type SectionHeadingSet } from "./SectionHeadings.ts";

export {
  DEFAULT_LOCALE,
  deMessages,
  enMessages,
  esMessages,
  frMessages,
  isSupportedLocale,
  jaMessages,
  koMessages,
  localeToLanguageName,
  type MessageCatalog,
  parseLocaleAlias,
  ptMessages,
  resolveLocale,
  SECTION_HEADINGS,
  type SectionHeadingSet,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  zhCNMessages,
  zhTWMessages,
};

/** カタログ登録済みのロケール。未登録のロケールは `en` へ代替する。 */
const LOCALE_CATALOGS: Partial<Record<SupportedLocale, MessageCatalog>> = {
  de: deMessages,
  ja: jaMessages,
  en: enMessages,
  pt: ptMessages,
  "zh-CN": zhCNMessages,
  "zh-TW": zhTWMessages,
  es: esMessages,
  fr: frMessages,
  ko: koMessages,
};

export function getMessages(
  locale: SupportedLocale = DEFAULT_LOCALE,
): MessageCatalog {
  return LOCALE_CATALOGS[locale] ?? enMessages;
}
