import {
  enMessages,
  getMessages as getI18nMessages,
  jaMessages,
  type MessageCatalog,
} from "../i18n/index.ts";
import {
  DisplayLocale,
  type DisplayLocaleValue,
} from "../vo/WorkflowDomainVo.ts";

export type { MessageCatalog };

export const MESSAGES: Readonly<Record<DisplayLocaleValue, MessageCatalog>> = {
  ja: jaMessages,
  en: enMessages,
};

export function getMessages(
  locale?: DisplayLocaleValue | DisplayLocale,
): MessageCatalog {
  const code =
    locale instanceof DisplayLocale ? locale.getValue() : (locale ?? "ja");
  return getI18nMessages(code);
}
