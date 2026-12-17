import { z } from 'zod';

export const SCRAPER_ERROR_CODES = [
  'INVALID_REQUEST',
  'INVALID_TARGET',
  'TARGET_NOT_FOUND',
  'UNSUPPORTED_TARGET',
  'ENGINE_UNAVAILABLE',
  'CAPABILITY_UNAVAILABLE',
  'CONNECTOR_UNAVAILABLE',
  'POLICY_RESTRICTED',
  'ROBOTS_RESTRICTED',
  'AUTHORIZATION_REQUIRED',
  'CHALLENGE_DETECTED',
  'UNSAFE_NETWORK_DESTINATION',
  'RATE_LIMITED',
  'REQUEST_TIMEOUT',
  'RESOURCE_LIMIT_EXCEEDED',
  'CANCELLED',
  'EXTRACTION_FAILED',
  'INTERNAL_ERROR',
] as const;

export const scraperErrorCodeSchema = z.enum(SCRAPER_ERROR_CODES);
export type ScraperErrorCode = z.infer<typeof scraperErrorCodeSchema>;

const definitions: Readonly<Record<ScraperErrorCode, { message: string; retryable: boolean }>> = {
  INVALID_REQUEST: { message: 'The extraction request is invalid.', retryable: false },
  INVALID_TARGET: { message: 'The target is not a valid address.', retryable: false },
  TARGET_NOT_FOUND: { message: 'The page does not exist or is no longer available.', retryable: false },
  UNSUPPORTED_TARGET: { message: 'This kind of target is not supported yet.', retryable: false },
  ENGINE_UNAVAILABLE: { message: 'No extraction engine is available for this request.', retryable: true },
  CAPABILITY_UNAVAILABLE: { message: 'The request needs a capability that is not available.', retryable: false },
  CONNECTOR_UNAVAILABLE: { message: 'This platform can only be read through an approved connector, and none is available yet.', retryable: false },
  POLICY_RESTRICTED: { message: 'The scraper policy does not permit this target.', retryable: false },
  ROBOTS_RESTRICTED: { message: 'The site does not permit crawling this address.', retryable: false },
  AUTHORIZATION_REQUIRED: { message: 'The site requires authorization that the scraper does not have.', retryable: false },
  CHALLENGE_DETECTED: { message: 'The site presented an access challenge, so the crawl stopped.', retryable: false },
  UNSAFE_NETWORK_DESTINATION: { message: 'The address resolves to a destination the scraper may not contact.', retryable: false },
  RATE_LIMITED: { message: 'A rate or usage limit was reached.', retryable: true },
  REQUEST_TIMEOUT: { message: 'The site or the crawl took too long to respond.', retryable: true },
  RESOURCE_LIMIT_EXCEEDED: { message: 'The crawl reached a resource limit.', retryable: false },
  CANCELLED: { message: 'The crawl was cancelled.', retryable: false },
  EXTRACTION_FAILED: { message: 'The extraction failed.', retryable: true },
  INTERNAL_ERROR: { message: 'An internal error occurred.', retryable: true },
};

export const extractionErrorSchema = z.object({
  code: scraperErrorCodeSchema,
  message: z.string().max(300),
  retryable: z.boolean(),
  correlationId: z.string().max(100).optional(),
  /** The PLAN K `scraper.jobs.errorCode` value, kept for API compatibility. */
  legacyCode: z.string().max(60).optional(),
}).strict();
export type ExtractionError = z.infer<typeof extractionErrorSchema>;

/**
 * A classified scraper failure. `message` is always the fixed, user-safe text
 * for the code; internal detail is never carried.
 */
export class ScraperError extends Error {
  readonly retryable: boolean;

  constructor(readonly code: ScraperErrorCode, readonly legacyCode?: string) {
    super(definitions[code].message);
    this.name = 'ScraperError';
    this.retryable = definitions[code].retryable;
  }

  toJSON(correlationId?: string): ExtractionError {
    return {
      code: this.code, message: this.message, retryable: this.retryable,
      ...(correlationId && { correlationId }), ...(this.legacyCode && { legacyCode: this.legacyCode }),
    };
  }
}

export function safeErrorMessage(code: ScraperErrorCode): string {
  return definitions[code].message;
}

export function isRetryable(code: ScraperErrorCode): boolean {
  return definitions[code].retryable;
}

/**
 * PLAN K stores these strings in `scraper.jobs.errorCode`. Keys are kept as is
 * for API compatibility; the value is the structured category.
 */
export const LEGACY_ERROR_CODES: Readonly<Record<string, ScraperErrorCode>> = {
  ROBOTS_UNAVAILABLE: 'ROBOTS_RESTRICTED',
  ROBOTS_DENIED: 'ROBOTS_RESTRICTED',
  BOT_CHALLENGE: 'CHALLENGE_DETECTED',
  SITE_ACCESS_DENIED: 'AUTHORIZATION_REQUIRED',
  BANDWIDTH_BUDGET_UNAVAILABLE: 'INTERNAL_ERROR',
  BANDWIDTH_BUDGET_REACHED: 'RATE_LIMITED',
  EGRESS_UNAVAILABLE: 'EXTRACTION_FAILED',
  CRAWL_TIMEOUT: 'REQUEST_TIMEOUT',
  CRAWL_FAILED: 'EXTRACTION_FAILED',
  // Added in Phase 01 (additive, more specific than EGRESS_UNAVAILABLE/CRAWL_FAILED).
  UNSAFE_DESTINATION: 'UNSAFE_NETWORK_DESTINATION',
  RESPONSE_TOO_LARGE: 'RESOURCE_LIMIT_EXCEEDED',
  UPSTREAM_TIMEOUT: 'REQUEST_TIMEOUT',
  REQUEST_BUDGET_REACHED: 'RESOURCE_LIMIT_EXCEEDED',
  REDIRECT_LIMIT: 'RESOURCE_LIMIT_EXCEEDED',
  CRAWL_CANCELLED: 'CANCELLED',
  TARGET_RESTRICTED: 'POLICY_RESTRICTED',
  TARGET_UNSUPPORTED: 'UNSUPPORTED_TARGET',
  ENGINE_UNAVAILABLE: 'ENGINE_UNAVAILABLE',
  CONNECTOR_UNAVAILABLE: 'CONNECTOR_UNAVAILABLE',
  // 401 on the start page (or its redirect chain); 429 after the bounded Retry-After retries.
  AUTHORIZATION_REQUIRED: 'AUTHORIZATION_REQUIRED',
  SITE_RATE_LIMITED: 'RATE_LIMITED',
  // Added in Phase 02 (HTTP acquisition and extraction).
  RESOURCE_NOT_FOUND: 'TARGET_NOT_FOUND',
  RESOURCE_GONE: 'TARGET_NOT_FOUND',
  UNSUPPORTED_CONTENT: 'UNSUPPORTED_TARGET',
  UPSTREAM_UNAVAILABLE: 'EXTRACTION_FAILED',
  EXTRACTOR_FAILED: 'EXTRACTION_FAILED',
  CONTENT_TOO_LARGE: 'RESOURCE_LIMIT_EXCEEDED',
  LEGALLY_UNAVAILABLE: 'POLICY_RESTRICTED',
  REDIRECT_RESTRICTED: 'POLICY_RESTRICTED',
  HTTP_CLIENT_ERROR: 'EXTRACTION_FAILED',
  REDIRECT_WITHOUT_LOCATION: 'EXTRACTION_FAILED',
  // Browser acquisition (Phase 03, SD-037).
  RENDER_TIMEOUT: 'REQUEST_TIMEOUT',
  BROWSER_UNAVAILABLE: 'ENGINE_UNAVAILABLE',
  BROWSER_BUSY: 'ENGINE_UNAVAILABLE',
  BROWSER_CRASHED: 'EXTRACTION_FAILED',
  NAVIGATION_FAILED: 'EXTRACTION_FAILED',
  RENDER_FAILED: 'EXTRACTION_FAILED',
  RESOURCE_LIMIT_EXCEEDED: 'RESOURCE_LIMIT_EXCEEDED',
  POLICY_RESTRICTED: 'POLICY_RESTRICTED',
};

export function fromLegacyCode(legacyCode: string): ScraperError {
  return new ScraperError(LEGACY_ERROR_CODES[legacyCode] ?? 'EXTRACTION_FAILED', legacyCode);
}

/** Converts anything thrown into a safe, classified error without leaking internals. */
export function toScraperError(error: unknown): ScraperError {
  if (error instanceof ScraperError) return error;
  return new ScraperError('INTERNAL_ERROR');
}
