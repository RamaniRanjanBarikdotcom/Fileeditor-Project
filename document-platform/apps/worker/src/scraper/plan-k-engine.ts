import { createHash } from 'node:crypto';
import {
  evidenceId, executionScoped, fieldWithEvidence, fromLegacyCode, isTimeout,
  type EngineContext, type EngineDefinition, type EngineExecutionResult, type EngineHealthResult, type EngineSupportResult,
  type ExtractionRecord, type ExtractionRequest, type ExtractionTarget, type ResourceUsage, type RunOutcome, type ScraperEngine,
  type ExtractionWarning, type SourceEvidence,
} from '@docconv/scraper-core';
import { crawl, CrawlPolicyError, MAX_PROTECTED_PAGES, type CrawlOptions, type CrawlResponse } from './crawl';

export const PLAN_K_ENGINE_ID = 'plan-k-crawler';

/**
 * The existing PLAN K crawler behind the common engine contract. Capabilities
 * are only those the crawler actually has: fetching through the isolated
 * egress, the page <title>, same-origin link discovery, and field evidence
 * built from what was fetched.
 */
export const planKDefinition: EngineDefinition = {
  id: PLAN_K_ENGINE_ID,
  version: '1.0.0',
  description: 'Bounded same-origin HTML crawl through the scraper egress service: page URL, title and status.',
  capabilities: ['http-acquisition', 'static-html-extraction', 'link-discovery', 'source-evidence'],
  targetKinds: ['url'],
  modes: ['crawl'],
  fields: ['url', 'title', 'status'],
};

/** Fetches one page through the egress for a tenant, honouring the per-host delay. */
export type PageFetcher = (url: URL, signal: AbortSignal, options: { orgId: string; perHostDelayMs: number }) => Promise<CrawlResponse>;

export interface PlanKEngineOptions {
  fetchPage: PageFetcher;
  /** False when the egress URL or token is not configured. */
  configured: boolean;
  /** Reachability of the egress service. */
  probe: () => Promise<boolean>;
  /** 429 policy override (tests use short waits); production uses RATE_LIMIT_POLICY. */
  rateLimit?: CrawlOptions['rateLimit'];
}

/** Legacy codes that are policy outcomes rather than technical failures. */
const RESTRICTED = new Set([
  'ROBOTS_UNAVAILABLE', 'ROBOTS_DENIED', 'BOT_CHALLENGE', 'SITE_ACCESS_DENIED', 'AUTHORIZATION_REQUIRED', 'UNSAFE_DESTINATION',
]);

export class PlanKEngine implements ScraperEngine {
  readonly definition = planKDefinition;

  constructor(private readonly options: PlanKEngineOptions) {}

  available(): boolean {
    return this.options.configured;
  }

  async supports(target: ExtractionTarget): Promise<EngineSupportResult> {
    return target.kind === 'url'
      ? { supported: true, reason: 'robots.txt-checked same-origin crawl through the egress service' }
      : { supported: false, reason: 'only web addresses are crawled' };
  }

  async healthCheck(): Promise<EngineHealthResult> {
    const healthy = this.options.configured && await this.options.probe().catch(() => false);
    return { status: healthy ? 'healthy' : 'unavailable', checkedAt: new Date().toISOString(),
      ...(!healthy && { detail: this.options.configured ? 'egress unreachable' : 'egress not configured' }) };
  }

  async execute(request: ExtractionRequest, context: EngineContext): Promise<EngineExecutionResult> {
    const started = Date.now();
    const { budget, signal } = context;
    const usage: ResourceUsage = { requests: 0, bytes: 0, pages: 0, redirects: 0, durationMs: 0 };
    const fetched = new Map<string, { retrievedAt: string; contentHash: string }>();
    const chainDepth = new Map<string, number>();
    const target = request.targets[0];
    const warnings: ExtractionWarning[] = [];
    const done = (outcome: RunOutcome, records: ExtractionRecord[], evidence: SourceEvidence[], legacyCode?: string): EngineExecutionResult => ({
      engineId: this.definition.id, engineVersion: this.definition.version, outcome, records, evidence, warnings,
      errors: legacyCode ? [fromLegacyCode(legacyCode).toJSON(context.job.correlationId)] : [],
      usage: { ...usage, durationMs: Date.now() - started },
    });
    if (target?.kind !== 'url' || request.targets.length !== 1) return done('unsupported', [], [], 'TARGET_UNSUPPORTED');

    // The only network path the crawler gets. It is bound to the execution signal, not to the
    // signal the crawler passes: after the deadline, a cancellation or the end of executePlan,
    // no request starts, the request in flight is aborted, and a late response is discarded.
    const egress = executionScoped(signal, (scope, url: URL) =>
      this.options.fetchPage(url, scope, { orgId: context.job.orgId, perHostDelayMs: budget.perHostDelayMs }));
    // Budget enforcement wraps the unchanged crawler: every request passes here.
    const fetchPage = async (url: URL, deadline: AbortSignal): Promise<CrawlResponse> => {
      signal.throwIfAborted();
      const depth = chainDepth.get(url.href) ?? 0;
      if (depth > budget.maxRedirects) throw new CrawlPolicyError('REDIRECT_LIMIT');
      if (usage.requests >= budget.maxRequests) throw new CrawlPolicyError('REQUEST_BUDGET_REACHED');
      usage.requests++;
      const response = await egress(deadline, url);
      const body = Buffer.from(response.body ?? '', 'utf8');
      usage.bytes += body.length;
      if (body.length > budget.maxResponseBytes) throw new CrawlPolicyError('RESPONSE_TOO_LARGE');
      if (response.status >= 300 && response.status < 400 && response.location) {
        usage.redirects++;
        try {
          const next = new URL(response.location, url);
          next.hash = '';
          chainDepth.set(next.href, Math.max(chainDepth.get(next.href) ?? 0, depth + 1));
        } catch {
          // An unparsable Location is ignored by the crawler as well.
        }
      }
      fetched.set(url.href, { retrievedAt: new Date().toISOString(), contentHash: `sha256:${createHash('sha256').update(body).digest('hex')}` });
      return response;
    };

    try {
      let protectedPages = 0;
      const pages = await crawl(target.url, budget.maxPages, fetchPage, signal, {
        onProtectedPage: () => { protectedPages++; },
        ...(this.options.rateLimit && { rateLimit: this.options.rateLimit }),
      });
      usage.pages = pages.length;
      if (protectedPages) {
        warnings.push({ code: 'PAGES_REQUIRE_AUTHORIZATION',
          message: `${protectedPages} discovered page(s) answered 401; each was skipped with the paths below it, without retrying.` });
      }
      if (protectedPages >= MAX_PROTECTED_PAGES) {
        warnings.push({ code: 'AUTHORIZATION_LIMIT_REACHED',
          message: 'The crawl stopped requesting pages after repeated 401 responses; the pages already read are kept.' });
      }
      const records: ExtractionRecord[] = [];
      const evidence: SourceEvidence[] = [];
      pages.forEach((page, index) => {
        const recordId = `page:${index + 1}`;
        const source = fetched.get(page.url);
        const base = {
          recordId, engineId: this.definition.id, engineVersion: this.definition.version, artifactRef: null,
          sourceUrl: page.url, finalUrl: page.url, ...(source && { retrievedAt: source.retrievedAt, contentHash: source.contentHash }),
        } as const;
        const items: SourceEvidence[] = [
          { ...base, id: evidenceId(recordId, 'url'), field: 'url', status: 'observed', method: 'http', locator: 'request-url' },
          page.title
            ? { ...base, id: evidenceId(recordId, 'title'), field: 'title', status: 'observed', method: 'html-css', locator: 'title' }
            : { ...base, id: evidenceId(recordId, 'title'), field: 'title', status: 'missing', method: 'html-css', locator: 'title',
              note: 'The page has no <title> text.' },
          { ...base, id: evidenceId(recordId, 'status'), field: 'status', status: 'observed', method: 'http', locator: 'status-line' },
        ];
        evidence.push(...items);
        records.push({ id: recordId, targetUrl: page.url, fields: {
          url: fieldWithEvidence(page.url, items[0]!),
          title: fieldWithEvidence(page.title, items[1]!),
          status: fieldWithEvidence(page.status, items[2]!),
        } });
      });
      return done('success', records, evidence);
    } catch (error) {
      const legacyCode = error instanceof CrawlPolicyError ? error.code
        : signal.aborted ? (isTimeout(signal.reason) ? 'CRAWL_TIMEOUT' : 'CRAWL_CANCELLED') : 'CRAWL_FAILED';
      const outcome: RunOutcome = RESTRICTED.has(legacyCode) ? 'restricted' : legacyCode === 'CRAWL_CANCELLED' ? 'cancelled' : 'failed';
      return done(outcome, [], [], legacyCode);
    }
  }
}

/** Rebuilds the PLAN K page rows (and so byte-identical exports) from engine records. */
export function pagesFromRecords(records: readonly ExtractionRecord[]) {
  return records.map((record) => ({
    url: String(record.fields.url?.value ?? ''),
    title: typeof record.fields.title?.value === 'string' ? record.fields.title.value : '',
    status: Number(record.fields.status?.value ?? 0),
  }));
}
