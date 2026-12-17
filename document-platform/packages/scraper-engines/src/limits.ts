/**
 * Hard limits for one extraction run. Defaults follow MASTER_PLAN.md §27
 * (10 MiB HTML). Callers may lower them, never raise them past these values.
 */
export interface ExtractionLimits {
  /** Decoded HTML characters accepted for parsing. */
  maxHtmlChars: number;
  /** Parsed DOM nodes. */
  maxNodes: number;
  /** Custom records from a record selector. */
  maxRecords: number;
  /** Characters kept for one text value. */
  maxFieldChars: number;
  /** Characters kept for one HTML fragment value. */
  maxHtmlFieldChars: number;
  /** Characters of one JSON block (JSON-LD or embedded state). */
  maxJsonChars: number;
  /** Nesting depth of one JSON value. */
  maxJsonDepth: number;
  /** JSON-LD and embedded JSON blocks read per page. */
  maxJsonBlocks: number;
  /** Structured entities emitted per page. */
  maxEntities: number;
  maxTables: number;
  maxTableRows: number;
  maxTableColumns: number;
  /** A colspan or rowspan larger than this is clamped. */
  maxSpan: number;
  maxLinks: number;
  maxImages: number;
  maxHeadings: number;
  maxForms: number;
  maxFormFields: number;
  /** Simple selectors (compound parts) in one CSS selector. */
  maxSelectorParts: number;
  /** Comma-separated alternatives in one CSS selector. */
  maxSelectorGroups: number;
  /** Nesting of :not(), :is(), :has() and similar. */
  maxSelectorNesting: number;
  maxDiscoveredFields: number;
}

export const DEFAULT_LIMITS: Readonly<ExtractionLimits> = Object.freeze({
  maxHtmlChars: 10 * 1024 * 1024,
  maxNodes: 250_000,
  maxRecords: 500,
  maxFieldChars: 20_000,
  maxHtmlFieldChars: 50_000,
  maxJsonChars: 2 * 1024 * 1024,
  maxJsonDepth: 64,
  maxJsonBlocks: 50,
  maxEntities: 300,
  maxTables: 30,
  maxTableRows: 1000,
  maxTableColumns: 100,
  maxSpan: 100,
  maxLinks: 300,
  maxImages: 200,
  maxHeadings: 200,
  maxForms: 20,
  maxFormFields: 100,
  maxSelectorParts: 32,
  maxSelectorGroups: 8,
  maxSelectorNesting: 3,
  maxDiscoveredFields: 100,
});

/** Narrows the defaults; a larger value than the default is ignored. */
export function resolveLimits(overrides: Partial<ExtractionLimits> = {}): ExtractionLimits {
  const limits = { ...DEFAULT_LIMITS };
  for (const [key, value] of Object.entries(overrides) as Array<[keyof ExtractionLimits, number | undefined]>) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) limits[key] = Math.min(limits[key], Math.floor(value));
  }
  return limits;
}

/** Thrown when input exceeds a limit; carries the limit name, never the input. */
export class LimitExceededError extends Error {
  constructor(readonly limit: keyof ExtractionLimits | string, detail: string) {
    super(detail);
    this.name = 'LimitExceededError';
  }
}

export function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}
