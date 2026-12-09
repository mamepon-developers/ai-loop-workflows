import {
  getMessages as getI18nMessages,
  type MessageCatalog,
} from "../i18n/index.ts";
import {
  DISPLAY_LOCALE_VALUES,
  DisplayLocale,
  type DisplayLocaleValue,
} from "../vo/WorkflowDomainVo.ts";

export type { MessageCatalog };

export const MESSAGES: Readonly<Record<DisplayLocaleValue, MessageCatalog>> =
  Object.freeze(
    Object.fromEntries(
      DISPLAY_LOCALE_VALUES.map((locale) => [locale, getI18nMessages(locale)]),
    ) as Record<DisplayLocaleValue, MessageCatalog>,
  );

export function getMessages(
  locale?: DisplayLocaleValue | DisplayLocale,
): MessageCatalog {
  const code =
    locale instanceof DisplayLocale ? locale.getValue() : (locale ?? "ja");
  return getI18nMessages(code);
}
