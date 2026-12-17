import { createHash, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  classifyTarget, executionScoped, fromLegacyCode, SAFE_RESPONSE_HEADERS,
  type AcquisitionEngine, type AcquisitionOutcome, type EngineContext, type EngineDefinition, type EngineHealthResult,
  type EngineSupportResult, type ExtractionTarget, type ExtractionWarning, type PageArtifact, type ResourceUsage, type RunOutcome,
} from '@docconv/scraper-core';
import { decodeText, detectCharset, parseContentType, sniffContent } from '@docconv/scraper-engines';
import { challengePage, CrawlPolicyError, RATE_LIMIT_POLICY, retryAfterMs, robotsPermit } from './crawl';

export const HTTP_ENGINE_ID = 'http-static';
export const HTTP_ENGINE_VERSION = '1.0.0';

/** Hard cap for one response through egress protocol v2 (the request can only lower it). */
export const EGRESS_V2_MAX_BYTES = 2 * 1024 * 1024;
/** robots.txt is read with its own small cap and never counts against the page's byte budget. */
export const ROBOTS_MAX_BYTES = 512 * 1024;

/** Egress protocol v2 response: raw bytes (base64) and an allowlisted set of headers. */
export interface EgressPage {
  status: number;
  bodyBase64: string;
  byteLength: number;
  headers: Partial<Record<typeof SAFE_RESPONSE_HEADERS[number], string>>;
  location?: string;
  contentType?: string;
  challenge?: boolean;
  retryAfter?: string;
}

/** One request through the egress, after bandwidth and host-delay reservations. Throws CrawlPolicyError. */
export type EgressFetcher = (url: URL, signal: AbortSignal, options: { orgId: string; perHostDelayMs: number; maxBytes: number }) => Promise<EgressPage>;

/** Bounded retries for transient upstream failures (5xx, egress timeouts), with full jitter. */
export const TRANSIENT_RETRY_POLICY = { maxRetries: 2, baseDelayMs: 1000, maxDelayMs: 8000 } as const;

export interface HttpEngineOptions {
  fetchPage: EgressFetcher;
  configured: boolean;
  probe: () => Promise<boolean>;
  rateLimit?: { maxRetries: number; maxWaitMs: number; defaultWaitMs: number };
  transientRetry?: { maxRetries: number; baseDelayMs: number; maxDelayMs: number };
  /** Random source for jitter (tests make it deterministic). */
  random?: (maxExclusive: number) => number;
  /** Receives each artifact produced, with its job id, so the worker can keep it for the retention period. */
  onArtifact?: (jobId: string | undefined, artifact: PageArtifact) => void;
}

const RESTRICTED_CODES = new Set(['ROBOTS_UNAVAILABLE', 'ROBOTS_DENIED', 'BOT_CHALLENGE', 'SITE_ACCESS_DENIED', 'AUTHORIZATION_REQUIRED',
  'UNSAFE_DESTINATION', 'LEGALLY_UNAVAILABLE', 'REDIRECT_RESTRICTED']);
const UNSUPPORTED_CODES = new Set(['UNSUPPORTED_CONTENT', 'CONNECTOR_UNAVAILABLE', 'TARGET_UNSUPPORTED']);
const TRANSIENT_EGRESS = new Set(['UPSTREAM_TIMEOUT', 'EGRESS_UNAVAILABLE']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

class Stop extends Error {
  constructor(readonly code: string, readonly outcome: RunOutcome) {
    super(code);
  }
}

function outcomeFor(code: string): RunOutcome {
  if (RESTRICTED_CODES.has(code)) return 'restricted';
  if (UNSUPPORTED_CODES.has(code)) return 'unsupported';
  return 'failed';
}

/**
 * E01: fetches one target through the isolated egress, once, and produces the
 * page artifact every extraction engine reads. Redirects are followed one hop at
 * a time: the egress revalidates each destination at connection time, and each
 * new address is classified again (a redirect to a restricted or social host
 * stops). robots.txt is honoured per origin. Requests, redirects, bytes and time
 * are bounded across the whole redirect and retry chain. No cookies or
 * credentials are sent or kept.
 */
export class HttpAcquisitionEngine implements AcquisitionEngine {
  readonly definition: EngineDefinition = {
    id: HTTP_ENGINE_ID, version: HTTP_ENGINE_VERSION, stage: 'acquisition',
    description: 'Fetches one public page through the scraper egress (robots.txt, validated redirects, bounded retries) and records it as an artifact.',
    capabilities: ['http-acquisition', 'source-evidence'], targetKinds: ['url'], modes: ['extract', 'preview'], fields: [],
  };

  constructor(private readonly options: HttpEngineOptions) {}

  available(): boolean {
    return this.options.configured;
  }

  async supports(target: ExtractionTarget): Promise<EngineSupportResult> {
    return target.kind === 'url'
      ? { supported: true, reason: 'one public page through the egress service' }
      : { supported: false, reason: 'only web addresses are fetched' };
  }

  async healthCheck(): Promise<EngineHealthResult> {
    const healthy = this.options.configured && await this.options.probe().catch(() => false);
    return { status: healthy ? 'healthy' : 'unavailable', checkedAt: new Date().toISOString(),
      ...(!healthy && { detail: this.options.configured ? 'egress unreachable' : 'egress not configured' }) };
  }

  async acquire(target: ExtractionTarget, context: EngineContext): Promise<AcquisitionOutcome> {
    const started = Date.now();
    const { budget, signal, policy, job } = context;
    const usage: ResourceUsage = { requests: 0, bytes: 0, pages: 0, redirects: 0, durationMs: 0 };
    const warnings: ExtractionWarning[] = [];
    const rateLimit = this.options.rateLimit ?? RATE_LIMIT_POLICY;
    const transient = this.options.transientRetry ?? TRANSIENT_RETRY_POLICY;
    const random = this.options.random ?? randomInt;
    const finish = (outcome: RunOutcome, code?: string, artifact?: PageArtifact): AcquisitionOutcome => ({
      outcome, ...(artifact && { artifact }), warnings,
      errors: code ? [fromLegacyCode(code).toJSON(job.correlationId)] : [],
      usage: { ...usage, durationMs: Date.now() - started },
    });
    if (target.kind !== 'url') return finish('unsupported', 'TARGET_UNSUPPORTED');

    // The only network path: revoked when the execution ends, times out or is cancelled.
    const egress = executionScoped(signal, (scope, url: URL, maxBytes: number) =>
      this.options.fetchPage(url, scope, { orgId: job.orgId, perHostDelayMs: budget.perHostDelayMs, maxBytes }));
    // Page bytes across the redirect and retry chain share one budget.
    let pageBytesLeft = Math.min(budget.maxResponseBytes, EGRESS_V2_MAX_BYTES);

    const request = async (url: URL, purpose: 'page' | 'robots'): Promise<EgressPage> => {
      signal.throwIfAborted();
      if (usage.requests >= budget.maxRequests) throw new Stop('REQUEST_BUDGET_REACHED', 'failed');
      const maxBytes = purpose === 'robots' ? ROBOTS_MAX_BYTES : pageBytesLeft;
      if (maxBytes < 1024) throw new Stop('CONTENT_TOO_LARGE', 'failed');
      usage.requests++;
      let response: EgressPage;
      try {
        response = await egress(signal, url, maxBytes);
      } catch (error) {
        if (error instanceof CrawlPolicyError) throw new Stop(error.code === 'RESPONSE_TOO_LARGE' ? 'CONTENT_TOO_LARGE' : error.code, outcomeFor(error.code));
        throw error;
      }
      const length = Math.max(0, Math.floor(response.byteLength ?? 0));
      usage.bytes += length;
      if (purpose === 'page') pageBytesLeft -= length;
      return response;
    };

    /** 429 honours a bounded Retry-After; 5xx and egress timeouts retry with backoff and jitter. */
    const requestWithRetries = async (url: URL, purpose: 'page' | 'robots'): Promise<EgressPage> => {
      let rateLimited = 0;
      let failures = 0;
      for (;;) {
        let response: EgressPage;
        try {
          response = await request(url, purpose);
        } catch (error) {
          if (error instanceof Stop && TRANSIENT_EGRESS.has(error.code) && failures < transient.maxRetries) {
            failures++;
            await sleep(this.backoff(failures, transient, random), undefined, { signal });
            continue;
          }
          throw error;
        }
        const body = response.status === 429 || response.status === 503 ? decodeText(Buffer.from(response.bodyBase64 ?? '', 'base64'), 'utf-8') : '';
        if (response.status === 429 && !challengePage({ status: 429, body, challenge: response.challenge })) {
          const wait = retryAfterMs(response.retryAfter) ?? rateLimit.defaultWaitMs;
          if (rateLimited >= rateLimit.maxRetries || wait > rateLimit.maxWaitMs) throw new Stop('SITE_RATE_LIMITED', 'failed');
          rateLimited++;
          await sleep(wait, undefined, { signal });
          continue;
        }
        if (response.status >= 500 && response.status <= 599 && failures < transient.maxRetries) {
          failures++;
          const advised = response.status === 503 ? retryAfterMs(response.retryAfter) : undefined;
          if (advised !== undefined && advised > rateLimit.maxWaitMs) throw new Stop('UPSTREAM_UNAVAILABLE', 'failed');
          await sleep(advised ?? this.backoff(failures, transient, random), undefined, { signal });
          continue;
        }
        return response;
      }
    };

    const robotsCache = new Map<string, string>();
    const checkRobots = async (url: URL): Promise<void> => {
      if (policy.robots !== 'respect') return;
      let rules = robotsCache.get(url.origin);
      if (rules === undefined) {
        let robotsUrl = new URL('/robots.txt', url.origin);
        let robots = await requestWithRetries(robotsUrl, 'robots');
        for (let hops = 0; robots.location && robots.status >= 300 && robots.status < 400 && hops < 4; hops++) {
          const next = new URL(robots.location, robotsUrl);
          if (next.origin !== url.origin) throw new Stop('ROBOTS_UNAVAILABLE', 'restricted');
          robotsUrl = next;
          robots = await requestWithRetries(next, 'robots');
        }
        const body = decodeText(Buffer.from(robots.bodyBase64 ?? '', 'base64'), 'utf-8');
        if (challengePage({ status: robots.status, body, challenge: robots.challenge })) throw new Stop('BOT_CHALLENGE', 'restricted');
        if (robots.status >= 300 && ![404, 410].includes(robots.status)) throw new Stop('ROBOTS_UNAVAILABLE', 'restricted');
        rules = robots.status < 300 ? body : '';
        robotsCache.set(url.origin, rules);
      }
      if (!robotsPermit(rules, url)) throw new Stop('ROBOTS_DENIED', 'restricted');
    };

    try {
      let url = new URL(target.url);
      url.hash = '';
      const redirects: PageArtifact['redirects'] = [];
      let response: EgressPage;
      for (;;) {
        if (redirects.length) {
          // Each redirect target is a new target: classified again and checked against robots.txt.
          const classification = classifyTarget({ kind: 'url', url: url.href }, { policy });
          if (classification.policy === 'restricted') throw new Stop('REDIRECT_RESTRICTED', 'restricted');
          if (classification.policy === 'connector-required') throw new Stop('CONNECTOR_UNAVAILABLE', 'unsupported');
          if (classification.policy === 'unsupported') throw new Stop('UNSUPPORTED_CONTENT', 'unsupported');
        }
        await checkRobots(url);
        response = await requestWithRetries(url, 'page');
        if (!REDIRECT_STATUSES.has(response.status)) break;
        if (!response.location) throw new Stop('REDIRECT_WITHOUT_LOCATION', 'failed');
        if (redirects.length >= budget.maxRedirects) throw new Stop('REDIRECT_LIMIT', 'failed');
        let next: URL;
        try {
          next = new URL(response.location, url);
        } catch {
          throw new Stop('REDIRECT_WITHOUT_LOCATION', 'failed');
        }
        if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Stop('UNSAFE_DESTINATION', 'restricted');
        if (next.username || next.password) throw new Stop('UNSAFE_DESTINATION', 'restricted');
        next.hash = '';
        redirects.push({ from: url.href, to: next.href, status: response.status });
        usage.redirects++;
        url = next;
      }

      const bytes = Buffer.from(response.bodyBase64 ?? '', 'base64');
      const { mediaType: declared, charset: headerCharset } = parseContentType(response.headers?.['content-type'] ?? response.contentType);
      const sniff = sniffContent(bytes, declared);
      const textual = ['html', 'json', 'xml', 'feed', 'text'].includes(sniff.kind);
      const charset = textual ? detectCharset(bytes, headerCharset, sniff.kind) : null;
      const content = textual && charset ? decodeText(bytes, charset.charset) : '';
      const status = response.status;

      if (challengePage({ status, body: content.slice(0, 200_000), challenge: response.challenge })) throw new Stop('BOT_CHALLENGE', 'restricted');
      if (status === 401) throw new Stop('AUTHORIZATION_REQUIRED', 'restricted');
      if (status === 403) throw new Stop('SITE_ACCESS_DENIED', 'restricted');
      if (status === 451) throw new Stop('LEGALLY_UNAVAILABLE', 'restricted');
      if (status === 404) throw new Stop('RESOURCE_NOT_FOUND', 'failed');
      if (status === 410) throw new Stop('RESOURCE_GONE', 'failed');
      if (status >= 500) throw new Stop('UPSTREAM_UNAVAILABLE', 'failed');
      if (status >= 400 || status < 200 || status >= 300) throw new Stop('HTTP_CLIENT_ERROR', 'failed');
      if (status === 204 || status === 205 || bytes.length === 0) throw new Stop('UNSUPPORTED_CONTENT', 'unsupported');
      if (bytes.length > budget.maxResponseBytes) throw new Stop('CONTENT_TOO_LARGE', 'failed');
      if (sniff.sniffed) warnings.push({ code: 'CONTENT_TYPE_SNIFFED', message: `Read as ${sniff.mediaType} (the server declared ${declared || 'no type'}).` });
      if (!textual) warnings.push({ code: 'UNSUPPORTED_CONTENT', message: `${sniff.mediaType || 'This content'} is not a page this phase can read.` });

      const headers: PageArtifact['headers'] = {};
      for (const name of SAFE_RESPONSE_HEADERS) {
        const value = response.headers?.[name];
        if (typeof value === 'string') headers[name] = value.slice(0, 1000);
      }
      const finalClassification = classifyTarget({ kind: 'url', url: url.href }, { policy });
      const contentHash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      usage.pages = 1;
      const artifact: PageArtifact = {
        id: `artifact:${contentHash.slice(7, 31)}`, requestedUrl: new URL(target.url).href, finalUrl: url.href, status, headers,
        mediaType: sniff.mediaType || 'application/octet-stream', contentKind: sniff.kind,
        charset: charset?.charset ?? null, charsetSource: charset?.source ?? 'not-applicable',
        retrievedAt: new Date().toISOString(), byteLength: bytes.length, content, contentHash,
        acquisitionEngineId: HTTP_ENGINE_ID, acquisitionEngineVersion: HTTP_ENGINE_VERSION, redirects,
        policyDecision: finalClassification.policy,
      };
      this.options.onArtifact?.(job.jobId, artifact);
      return finish('success', undefined, artifact);
    } catch (error) {
      if (error instanceof Stop) return finish(error.outcome, error.code);
      if (signal.aborted) throw signal.reason;
      return finish('failed', 'CRAWL_FAILED');
    }
  }

  private backoff(attempt: number, policy: { baseDelayMs: number; maxDelayMs: number }, random: (max: number) => number): number {
    const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
    return Math.max(1, random(Math.max(2, ceiling)));
  }
}
