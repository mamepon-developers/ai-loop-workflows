import {
  DEFAULT_LOCALE,
  isSupportedLocale,
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "./Locale.ts";
import type { MessageCatalog } from "./MessageCatalog.ts";
import { enMessages } from "./messages/en.ts";
import { jaMessages } from "./messages/ja.ts";

export {
  DEFAULT_LOCALE,
  enMessages,
  isSupportedLocale,
  jaMessages,
  type MessageCatalog,
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
};

export function getMessages(
  locale: SupportedLocale = DEFAULT_LOCALE,
): MessageCatalog {
  return locale === "en" ? enMessages : jaMessages;
}
