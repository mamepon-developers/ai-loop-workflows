import type { MessageCatalog } from "../MessageCatalog.ts";

export const enMessages: MessageCatalog = {
  none: "(none)",
  noBody: "(no body)",
  unlimited: "unlimited",
  noInvestigation: "(no investigation notes)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (run log: ${trimmed})` : "";
  },
};
