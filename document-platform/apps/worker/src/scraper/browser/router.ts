import { challengePage } from '../crawl';
import type { EgressPage } from '../http-engine';
import type { InterceptedRequest, RequestHandler } from './contract';

/** One request through the scraper egress (v2). Never throws for upstream outcomes; `error` carries the egress code. */
export type BrowserEgress = (url: string, maxBytes: number, signal: AbortSignal) => Promise<{ page?: EgressPage; error?: string }>;

export interface RouterLimits {
  maxRequests: number;
  /** Bytes of response bodies for the whole task. */
  maxBytes: number;
  /** Redirect responses for the whole task. */
  maxRedirects: number;
  /** Cap for one response (the egress caps v2 at 2 MiB). */
  maxResponseBytes: number;
  /** Images are not needed to read a page; they are only fetched when asked for. */
  loadImages: boolean;
  /** Keep bounded JSON responses of the page's own data requests (response observation). */
  observeResponses: boolean;
}

/**
 * Checks a main-frame navigation (the first page, each redirect hop, pagination) before it
 * is fetched: target classification and robots.txt. Returns a stop code, or null to go on.
 */
export type NavigationGuard = (url: URL, signal: AbortSignal) => Promise<string | null>;

export const BLOCK_REASONS = [
  'NOT_HTTP', 'NON_READ_METHOD', 'REQUEST_BUDGET', 'BYTE_BUDGET', 'REDIRECT_BUDGET', 'RESOURCE_TYPE', 'UNSAFE_DESTINATION',
  'RESPONSE_TOO_LARGE', 'EGRESS_ERROR', 'DOWNLOAD_BLOCKED', 'STOPPED', 'NAVIGATION_REFUSED',
] as const;
export type BlockReason = typeof BLOCK_REASONS[number];

export interface ObservedResponse { url: string; status: number; body: string }

export interface RouterStats {
  requests: number;
  fulfilled: number;
  bytes: number;
  redirects: number;
  blocked: Partial<Record<BlockReason, number>>;
  /** Main-frame document responses in order (the last one is the page that was rendered). */
  documents: Array<{ url: string; status: number; contentType: string; challenge: boolean; retryAfter?: string }>;
  observed: ObservedResponse[];
  /** Requests currently waiting for the egress. */
  inFlight: number;
  /** When each request now waiting for the egress started (see `recentInFlight`). */
  inFlightStarted: number[];
  /** Redirect hops of main-frame navigations. */
  navigationRedirects: Array<{ from: string; to: string; status: number }>;
  /** The first stop code a navigation guard returned (robots, restricted target, ...). */
  navigationStop?: string;
  /**
   * A main-frame redirect target the browser was not allowed to follow by itself. Chromium
   * follows a fulfilled redirect without asking the interceptor again (Playwright documents
   * this), so the router never lets it: the caller navigates to this URL, through the router.
   */
  pendingRedirect?: string;
}

/** A request outstanding this long is treated as long-lived (long-poll, stream) and no longer holds readiness. */
export const LONG_LIVED_REQUEST_MS = 2_000;

/**
 * Requests waiting for the egress that may still change the page. Long-lived ones are left
 * out, so a long-poll cannot hold readiness the way global network idle would (B5).
 */
export function recentInFlight(stats: Pick<RouterStats, 'inFlightStarted'>, now = Date.now()) {
  return stats.inFlightStarted.filter((startedAt) => now - startedAt < LONG_LIVED_REQUEST_MS).length;
}

const BLOCKED_TYPES = new Set(['media', 'font', 'websocket', 'manifest', 'texttrack', 'eventsource', 'ping', 'cspviolationreport', 'other']);
const RENDERABLE_DOCUMENT = /^(?:text\/html|application\/xhtml\+xml|text\/plain|application\/xml|text\/xml|image\/svg\+xml|application\/json)\b/i;
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const OBSERVED_MAX = 20;
const OBSERVED_BYTES = 256 * 1024;

/** Response headers handed to Chromium: the egress allowlist minus anything that could set state. */
function browserHeaders(page: EgressPage): Record<string, string> {
  const headers: Record<string, string> = {};
  if (page.contentType) headers['content-type'] = page.contentType.slice(0, 200);
  const language = page.headers['content-language'];
  if (language) headers['content-language'] = language;
  return headers;
}

/**
 * Routes every request of one task through the egress under the task's budgets.
 * Nothing reaches the network any other way: requests this handler refuses are
 * aborted, and the browser's proxy settings and the container network stop anything
 * that is not intercepted.
 */
export function createRequestRouter(egress: BrowserEgress, limits: RouterLimits, signal: AbortSignal,
  guardNavigation?: NavigationGuard): { handler: RequestHandler; stats: RouterStats } {
  const stats: RouterStats = { requests: 0, fulfilled: 0, bytes: 0, redirects: 0, blocked: {}, documents: [], observed: [], inFlight: 0, inFlightStarted: [],
    navigationRedirects: [] };
  const block = async (request: InterceptedRequest, reason: BlockReason) => {
    stats.blocked[reason] = (stats.blocked[reason] ?? 0) + 1;
    // Once a page is loaded, a refused main-frame navigation (a step, a script, a form post) is
    // answered with an empty 204, so Chromium stays on the page. Aborting it would replace the
    // page with Chromium's network-error page and lose what was loaded.
    if (request.isNavigation && request.isMainFrame && stats.documents.length) {
      await request.fulfill({ status: 204, headers: {}, body: Buffer.alloc(0) }).catch(() => undefined);
      return;
    }
    await request.abort().catch(() => undefined);
  };

  const handler: RequestHandler = async (request) => {
    if (signal.aborted) return block(request, 'STOPPED');
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return block(request, 'NOT_HTTP');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return block(request, 'NOT_HTTP');
    if (request.method !== 'GET' && request.method !== 'HEAD') return block(request, 'NON_READ_METHOD');
    if (BLOCKED_TYPES.has(request.resourceType) || (request.resourceType === 'image' && !limits.loadImages)) {
      return block(request, 'RESOURCE_TYPE');
    }
    if (request.isNavigation && request.isMainFrame && guardNavigation) {
      let stop: string | null;
      try {
        stop = await guardNavigation(url, signal);
      } catch {
        stop = 'ROBOTS_UNAVAILABLE';
      }
      if (stop) {
        stats.navigationStop ??= stop;
        return block(request, 'NAVIGATION_REFUSED');
      }
    }
    // Subresource and frame redirects are followed here, hop by hop through the egress, so the
    // browser never follows one itself; main-frame redirects go back to the caller.
    let page: EgressPage | undefined;
    for (;;) {
      if (stats.requests >= limits.maxRequests) return block(request, 'REQUEST_BUDGET');
      const bytesLeft = limits.maxBytes - stats.bytes;
      if (bytesLeft < 1024) return block(request, 'BYTE_BUDGET');
      stats.requests++;
      stats.inFlight++;
      const startedAt = Date.now();
      stats.inFlightStarted.push(startedAt);
      let result: Awaited<ReturnType<BrowserEgress>>;
      try {
        result = await egress(url.href, Math.min(limits.maxResponseBytes, bytesLeft), signal);
      } catch {
        result = { error: 'EGRESS_UNAVAILABLE' };
      } finally {
        stats.inFlight--;
        stats.inFlightStarted.splice(stats.inFlightStarted.indexOf(startedAt), 1);
      }
      if (signal.aborted) return block(request, 'STOPPED');
      page = result.page;
      if (!page) {
        const reason: BlockReason = result.error === 'UNSAFE_DESTINATION' ? 'UNSAFE_DESTINATION'
          : result.error === 'RESPONSE_TOO_LARGE' ? 'RESPONSE_TOO_LARGE' : 'EGRESS_ERROR';
        return block(request, reason);
      }
      stats.bytes += page.byteLength;
      if (!(REDIRECT.has(page.status) && page.location)) break;
      if (stats.redirects >= limits.maxRedirects) return block(request, 'REDIRECT_BUDGET');
      stats.redirects++;
      let location: URL;
      try {
        location = new URL(page.location, url);
      } catch {
        return block(request, 'NOT_HTTP');
      }
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return block(request, 'NOT_HTTP');
      if (request.isNavigation && request.isMainFrame) {
        stats.navigationRedirects.push({ from: url.href, to: location.href, status: page.status });
        stats.pendingRedirect = location.href;
        // 204 ends the navigation without committing an error page that would race the next one.
        await request.fulfill({ status: 204, headers: {}, body: Buffer.alloc(0) }).catch(() => undefined);
        return;
      }
      url = location;
    }
    const contentType = page.contentType ?? '';
    if (request.isNavigation && page.status < 300 && contentType && !RENDERABLE_DOCUMENT.test(contentType)) {
      // A navigation to a file would become a download: refused before the browser sees a byte.
      return block(request, 'DOWNLOAD_BLOCKED');
    }
    let body = Buffer.from(page.bodyBase64 ?? '', 'base64');
    if (request.isNavigation && request.isMainFrame) {
      // The same challenge reading as the HTTP engine (SD-033): a challenge page is recorded and
      // reaches the browser empty, so its scripts never run and nothing tries to pass it.
      const challenge = challengePage({ status: page.status, body: body.subarray(0, 200_000).toString('utf8'), challenge: page.challenge });
      stats.documents.push({ url: url.href, status: page.status, contentType: contentType.slice(0, 200), challenge,
        ...(page.retryAfter && { retryAfter: page.retryAfter }) });
      if (challenge) body = Buffer.alloc(0);
    }
    if (limits.observeResponses && (request.resourceType === 'xhr' || request.resourceType === 'fetch') && page.status < 300
      && /\bjson\b/i.test(contentType) && body.length <= OBSERVED_BYTES && stats.observed.length < OBSERVED_MAX) {
      stats.observed.push({ url: url.href, status: page.status, body: body.toString('utf8') });
    }
    await request.fulfill({ status: page.status, headers: browserHeaders(page), body }).catch(() => undefined);
    stats.fulfilled++;
  };
  return { handler, stats };
}
