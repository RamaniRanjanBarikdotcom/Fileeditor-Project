import { createHash } from 'node:crypto';
import {
  browserRenderResultSchema, classifyTarget, executionScoped, fromLegacyCode,
  type AcquisitionEngine, type AcquisitionOutcome, type BrowserOptions, type BrowserRenderLimits, type BrowserRenderResult,
  type BrowserRenderTask, type EngineContext, type EngineDefinition, type EngineHealthResult, type EngineSupportResult,
  type ExtractionTarget, type ExtractionWarning, type PageArtifact, type ResourceUsage, type RunOutcome,
} from '@docconv/scraper-core';
import { minimizeRenderedHtml } from './browser/minimize';
import { CrawlPolicyError } from './crawl';

export const BROWSER_ENGINE_ID = 'browser-chromium';
export const BROWSER_ENGINE_VERSION = '1.0.0';

/** Sends one task to the browser service. Throws CrawlPolicyError for service-level refusals. */
export type BrowserRenderer = (task: BrowserRenderTask, signal: AbortSignal) => Promise<unknown>;

/** Administrator limits for one render (the request narrows time and redirects only). */
export interface BrowserEngineLimits {
  maxRequests: number;
  maxBytes: number;
  maxResponseBytes: number;
  maxTimeoutMs: number;
}

export const DEFAULT_BROWSER_LIMITS: BrowserEngineLimits = {
  maxRequests: 150, maxBytes: 8 * 1024 * 1024, maxResponseBytes: 2 * 1024 * 1024, maxTimeoutMs: 90_000,
};

export interface BrowserEngineOptions {
  render: BrowserRenderer;
  configured: boolean;
  probe: () => Promise<boolean>;
  /**
   * Reserves workspace bandwidth for the whole render and the start host's slot before
   * the browser starts (SD-033): the browser's own requests are bounded by `maxBytes`.
   */
  reserve: (url: URL, signal: AbortSignal, orgId: string, perHostDelayMs: number, bytes: number) => Promise<void>;
  limits?: BrowserEngineLimits;
  onArtifact?: (jobId: string | undefined, artifact: PageArtifact) => void;
  /** Only when the request asked for a screenshot. */
  onScreenshot?: (jobId: string | undefined, artifactId: string, png: Buffer) => void;
}

const RESTRICTED = new Set(['ROBOTS_UNAVAILABLE', 'ROBOTS_DENIED', 'BOT_CHALLENGE', 'SITE_ACCESS_DENIED', 'AUTHORIZATION_REQUIRED',
  'UNSAFE_DESTINATION', 'LEGALLY_UNAVAILABLE', 'REDIRECT_RESTRICTED', 'POLICY_RESTRICTED']);
const UNSUPPORTED = new Set(['UNSUPPORTED_CONTENT', 'CONNECTOR_UNAVAILABLE', 'TARGET_UNSUPPORTED']);

function outcomeFor(code: string): RunOutcome {
  if (RESTRICTED.has(code)) return 'restricted';
  if (UNSUPPORTED.has(code)) return 'unsupported';
  return 'failed';
}

/** Codes the browser service may return, as the worker records them. */
function storedCode(code: string): string {
  return ({ CANCELLED: 'CRAWL_CANCELLED', INVALID_SELECTOR: 'CRAWL_FAILED', INVALID_TASK: 'CRAWL_FAILED',
    EGRESS_UNAVAILABLE: 'EGRESS_UNAVAILABLE' } as Record<string, string>)[code] ?? code;
}

/** The request's browser settings, with infinite-scroll pagination expressed as an action. */
export function browserOptionsFor(context: EngineContext): BrowserOptions {
  const request = context.request;
  const options: BrowserOptions = { ...request?.browser };
  if (request?.pagination?.strategy === 'infinite-scroll' && !options.actions?.some((action) => action.type === 'infinite-scroll')) {
    const steps = Math.max(1, request.pagination.maxPages ?? 10);
    const recordSelector = request.schema?.recordSelector;
    // With a record selector, scrolling stops when no new records appear; without one, a bounded scroll.
    const action: NonNullable<BrowserOptions['actions']>[number] = recordSelector
      ? { type: 'infinite-scroll', recordSelector, maxSteps: Math.min(30, steps) }
      : { type: 'scroll', steps: Math.min(20, steps) };
    options.actions = [...(options.actions ?? []), action].slice(0, 10);
  }
  return options;
}

/**
 * E03: acquires one page with headless Chromium in the isolated browser service
 * (SD-037) and records the rendered DOM as an artifact every extraction engine reads.
 * Navigation policy (classification and robots.txt on every hop), network budgets and
 * the egress boundary are enforced by the service; this engine reserves bandwidth first,
 * validates the service's answer, maps outcomes as the HTTP engine does, and minimizes
 * the snapshot before anything is stored or extracted.
 */
export class BrowserAcquisitionEngine implements AcquisitionEngine {
  readonly definition: EngineDefinition = {
    id: BROWSER_ENGINE_ID, version: BROWSER_ENGINE_VERSION, stage: 'acquisition',
    description: 'Renders one public page with headless Chromium in the isolated browser service and records the rendered DOM as an artifact.',
    capabilities: ['dynamic-rendering', 'headless-browser', 'javascript-execution', 'screenshot-capture', 'network-response-observation',
      'infinite-scroll', 'source-evidence'],
    targetKinds: ['url'], modes: ['extract', 'preview'], fields: [],
  };

  constructor(private readonly options: BrowserEngineOptions) {}

  available(): boolean {
    return this.options.configured;
  }

  async supports(target: ExtractionTarget): Promise<EngineSupportResult> {
    return target.kind === 'url'
      ? { supported: true, reason: 'one public page rendered in the isolated browser service' }
      : { supported: false, reason: 'only web addresses are rendered' };
  }

  async healthCheck(): Promise<EngineHealthResult> {
    const healthy = this.options.configured && await this.options.probe().catch(() => false);
    return { status: healthy ? 'healthy' : 'unavailable', checkedAt: new Date().toISOString(),
      ...(!healthy && { detail: this.options.configured ? 'browser service unreachable' : 'browser service not configured' }) };
  }

  async acquire(target: ExtractionTarget, context: EngineContext): Promise<AcquisitionOutcome> {
    const started = Date.now();
    const { budget, signal, policy, job } = context;
    const limits = this.options.limits ?? DEFAULT_BROWSER_LIMITS;
    const usage: ResourceUsage = { requests: 0, bytes: 0, pages: 0, redirects: 0, durationMs: 0 };
    const warnings: ExtractionWarning[] = [];
    const finish = (outcome: RunOutcome, code?: string, artifact?: PageArtifact): AcquisitionOutcome => ({
      outcome, ...(artifact && { artifact }), warnings,
      errors: code ? [fromLegacyCode(storedCode(code)).toJSON(job.correlationId)] : [],
      usage: { ...usage, durationMs: Date.now() - started },
    });
    if (target.kind !== 'url') return finish('unsupported', 'TARGET_UNSUPPORTED');
    const url = new URL(target.url);
    url.hash = '';
    const timeoutMs = Math.min(limits.maxTimeoutMs, context.deadline - Date.now() - 2_000);
    if (timeoutMs < 5_000) return finish('failed', 'RENDER_TIMEOUT');
    const renderLimits: BrowserRenderLimits = {
      timeoutMs, maxRequests: limits.maxRequests, maxBytes: limits.maxBytes,
      maxRedirects: Math.min(20, budget.maxRedirects), maxResponseBytes: Math.min(limits.maxResponseBytes, budget.maxResponseBytes),
    };
    const render = executionScoped(signal, (scope, task: BrowserRenderTask) => this.options.render(task, scope));
    let result: BrowserRenderResult;
    try {
      await this.options.reserve(url, signal, job.orgId, budget.perHostDelayMs, renderLimits.maxBytes);
      const answer = await render(signal, {
        url: url.href, orgId: job.orgId, taskId: job.jobId ?? job.correlationId, policy,
        options: browserOptionsFor(context), limits: renderLimits,
      });
      const parsed = browserRenderResultSchema.safeParse(answer);
      if (!parsed.success) return finish('failed', 'RENDER_FAILED');
      result = parsed.data;
    } catch (error) {
      if (error instanceof CrawlPolicyError) return finish(outcomeFor(error.code), error.code);
      if (signal.aborted) throw signal.reason;
      return finish('failed', 'BROWSER_UNAVAILABLE');
    }
    if (result.rendering) {
      usage.requests = result.rendering.network.requests;
      usage.bytes = result.rendering.network.bytes;
      usage.redirects = result.rendering.network.redirects;
    }
    if (!result.ok) return finish(outcomeFor(result.code), result.code);

    // The same reading of the final response as the HTTP engine (SD-033).
    const status = result.status;
    if (result.challenge) return finish('restricted', 'BOT_CHALLENGE');
    if (status === 401) return finish('restricted', 'AUTHORIZATION_REQUIRED');
    if (status === 403) return finish('restricted', 'SITE_ACCESS_DENIED');
    if (status === 451) return finish('restricted', 'LEGALLY_UNAVAILABLE');
    if (status === 404 || status === 410) return finish('failed', status === 404 ? 'RESOURCE_NOT_FOUND' : 'RESOURCE_GONE');
    if (status >= 500) return finish('failed', 'UPSTREAM_UNAVAILABLE');
    if (status < 200 || status >= 300) return finish('failed', 'HTTP_CLIENT_ERROR');
    const finalClassification = classifyTarget({ kind: 'url', url: result.finalUrl }, { policy });
    if (finalClassification.policy === 'restricted') return finish('restricted', 'REDIRECT_RESTRICTED');
    if (finalClassification.policy === 'connector-required') return finish('unsupported', 'CONNECTOR_UNAVAILABLE');

    let html: string;
    try {
      html = minimizeRenderedHtml(result.html, result.finalUrl).html;
    } catch {
      return finish('failed', 'CONTENT_TOO_LARGE');
    }
    const bytes = Buffer.from(html, 'utf8');
    if (!bytes.length) return finish('unsupported', 'UNSUPPORTED_CONTENT');
    const rendering = result.rendering;
    if (rendering.snapshot.truncated) {
      warnings.push({ code: 'RENDERED_PAGE_TRUNCATED', message: 'The rendered page was larger than the snapshot limit; only its first part was read.' });
    }
    if (!rendering.readiness.ready) {
      warnings.push({ code: 'RENDER_NOT_SETTLED', message: rendering.readiness.basis === 'timeout'
        ? 'The page was still changing when the wait ended; some content may be missing.'
        : 'The page was read before it finished loading.' });
    }
    for (const action of rendering.actions) {
      if (action.status === 'refused' || action.status === 'failed') {
        warnings.push({ code: 'BROWSER_ACTION_STOPPED', message: `The ${action.type} step ${action.status === 'refused' ? 'was refused' : 'failed'} (${action.stopReason}).` });
      }
    }
    if (Object.keys(rendering.network.blocked).length) {
      warnings.push({ code: 'BROWSER_REQUESTS_BLOCKED', message: 'Some of the page\'s requests were blocked by the scraper\'s network rules.' });
    }
    const contentHash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    usage.pages = 1;
    const artifact: PageArtifact = {
      id: `artifact:${contentHash.slice(7, 31)}`, requestedUrl: url.href, finalUrl: result.finalUrl, status,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      // The snapshot is the rendered DOM serialized as HTML, whatever the document's original type.
      mediaType: 'text/html', contentKind: 'html', charset: 'utf-8', charsetSource: 'not-applicable',
      retrievedAt: new Date().toISOString(), byteLength: bytes.length, content: html, contentHash,
      acquisitionEngineId: BROWSER_ENGINE_ID, acquisitionEngineVersion: BROWSER_ENGINE_VERSION,
      redirects: result.redirects, policyDecision: finalClassification.policy,
      rendering,
    };
    this.options.onArtifact?.(job.jobId, artifact);
    if (result.screenshotBase64 && context.request?.browser?.screenshot) {
      this.options.onScreenshot?.(job.jobId, artifact.id, Buffer.from(result.screenshotBase64, 'base64'));
    }
    return finish('success', undefined, artifact);
  }
}
