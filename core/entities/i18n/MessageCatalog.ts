export interface MessageCatalog {
  readonly none: string;
  readonly noBody: string;
  readonly unlimited: string;
  readonly noInvestigation: string;
  readonly runLogSuffix: (url?: string | null) => string;
}
