import {
  classifyTarget, type AccessPolicy, type BrowserRenderLimits, type BrowserRenderTask, type BrowserRendering,
} from '@docconv/scraper-core';
import { DEFAULT_LIMITS, validateSelector } from '@docconv/scraper-engines';
import { challengePage, robotsPermit } from '../crawl';
import { RecordCollector, collectInPage, runAction, type ActionReport } from './actions';
import type { BrowserFrame, BrowserPage, RequestHandler } from './contract';
import { DEFAULT_CONTEXT } from './launch-options';
import type { BrowserManager } from './manager';
import { DEFAULT_READINESS, waitForReadiness, type ReadinessReport } from './readiness';
import { createRequestRouter, type BrowserEgress, type NavigationGuard, type RouterStats, recentInFlight } from './router';
import { DEFAULT_SNAPSHOT_LIMITS, takeSnapshot, type SnapshotResult } from './snapshot';

export type RenderTask = BrowserRenderTask;
export type RenderLimits = BrowserRenderLimits;

export type RenderResult =
  | { ok: true; finalUrl: string; status: number; contentType: string; challenge: boolean; html: string;
    redirects: Array<{ from: string; to: string; status: number }>; rendering: BrowserRendering; screenshotBase64?: string }
  | { ok: false; code: string; rendering?: BrowserRendering };

/** Every CSS selector a task carries, checked by the same validator the extraction engines use. */
export function invalidSelector(task: Pick<RenderTask, 'options'>): string | null {
  const selectors: string[] = [];
  if (task.options.waitFor) selectors.push(task.options.waitFor);
  for (const action of task.options.actions ?? []) {
    for (const key of ['selector', 'recordSelector', 'nextSelector', 'endSelector'] as const) {
      const value = (action as Record<string, unknown>)[key];
      if (typeof value === 'string') selectors.push(value);
    }
  }
  for (const selector of selectors) {
    try {
      validateSelector(selector, DEFAULT_LIMITS);
    } catch {
      return selector;
    }
  }
  return null;
}

const ROBOTS_MAX_BYTES = 512 * 1024;

/**
 * Main-frame navigations are checked like http-static's redirect hops: classified again
 * (restricted or social hosts stop) and checked against robots.txt (fetched through the
 * egress, cached per origin for the task).
 */
export function createNavigationGuard(egress: BrowserEgress, policy: AccessPolicy, onBytes: (bytes: number) => void): NavigationGuard {
  const robots = new Map<string, string>();
  let first = true;
  return async (url, signal) => {
    const classification = classifyTarget({ kind: 'url', url: url.href }, { policy });
    const initial = first;
    first = false;
    if (classification.policy === 'restricted') return initial ? 'POLICY_RESTRICTED' : 'REDIRECT_RESTRICTED';
    if (classification.policy === 'connector-required') return 'CONNECTOR_UNAVAILABLE';
    if (classification.policy === 'unsupported') return 'UNSUPPORTED_CONTENT';
    if (policy.robots !== 'respect') return null;
    let rules = robots.get(url.origin);
    if (rules === undefined) {
      let robotsUrl = new URL('/robots.txt', url.origin);
      let response = await egress(robotsUrl.href, ROBOTS_MAX_BYTES, signal);
      if (response.error === 'UNSAFE_DESTINATION') return 'UNSAFE_DESTINATION';
      for (let hops = 0; response.page?.location && response.page.status >= 300 && response.page.status < 400 && hops < 4; hops++) {
        onBytes(response.page.byteLength);
        robotsUrl = new URL(response.page.location, robotsUrl);
        response = await egress(robotsUrl.href, ROBOTS_MAX_BYTES, signal);
        if (response.error === 'UNSAFE_DESTINATION') return 'UNSAFE_DESTINATION';
      }
      if (!response.page) return 'ROBOTS_UNAVAILABLE';
      onBytes(response.page.byteLength);
      const body = Buffer.from(response.page.bodyBase64 ?? '', 'base64').toString('utf8');
      if (challengePage({ status: response.page.status, body, challenge: response.page.challenge })) return 'BOT_CHALLENGE';
      if (response.page.status >= 300 && ![404, 410].includes(response.page.status)) return 'ROBOTS_UNAVAILABLE';
      rules = response.page.status < 300 ? body : '';
      robots.set(url.origin, rules);
    }
    return robotsPermit(rules, url) ? null : 'ROBOTS_DENIED';
  };
}

class Stopped extends Error {}

function race<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Stopped());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Stopped());
    signal.addEventListener('abort', onAbort, { once: true });
    work.then((value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error: unknown) => { signal.removeEventListener('abort', onAbort); reject(error); });
  });
}

/** Every operation on the page races the task's deadline and cancellation (a page script can hang evaluate). */
function guardFrame(frame: BrowserFrame, signal: AbortSignal): BrowserFrame {
  return {
    url: () => frame.url(),
    evaluate: (fn, arg) => race(frame.evaluate(fn, arg), signal),
    childFrames: () => frame.childFrames().map((child) => guardFrame(child, signal)),
    markOwnerElement: (id) => race(frame.markOwnerElement(id), signal),
  };
}

function guardPage(page: BrowserPage, signal: AbortSignal): BrowserPage {
  return {
    setRequestHandler: (handler: RequestHandler) => race(page.setRequestHandler(handler), signal),
    goto: (url, timeoutMs) => race(page.goto(url, timeoutMs), signal),
    url: () => page.url(),
    mainFrame: () => guardFrame(page.mainFrame(), signal),
    click: (selector, timeoutMs) => race(page.click(selector, timeoutMs), signal),
    selectOption: (selector, value, timeoutMs) => race(page.selectOption(selector, value, timeoutMs), signal),
    screenshot: () => race(page.screenshot(), signal),
    onPopup: (callback) => page.onPopup(callback),
    onDownload: (callback) => page.onDownload(callback),
    onWebSocket: (callback) => page.onWebSocket(callback),
    onCrash: (callback) => page.onCrash(callback),
    close: () => page.close(),
  };
}

const MAX_SCREENSHOT_BYTES = 3 * 1024 * 1024;

function navigationFailure(stats: RouterStats, signal: AbortSignal, outer: AbortSignal): string {
  if (outer.aborted) return 'CANCELLED';
  if (signal.aborted) return 'RENDER_TIMEOUT';
  const blocked = stats.blocked;
  if (blocked.UNSAFE_DESTINATION) return 'UNSAFE_DESTINATION';
  if (blocked.DOWNLOAD_BLOCKED) return 'UNSUPPORTED_CONTENT';
  if (blocked.RESPONSE_TOO_LARGE) return 'CONTENT_TOO_LARGE';
  if (blocked.REQUEST_BUDGET || blocked.BYTE_BUDGET || blocked.REDIRECT_BUDGET) return 'RESOURCE_LIMIT_EXCEEDED';
  if (blocked.EGRESS_ERROR) return 'EGRESS_UNAVAILABLE';
  return 'NAVIGATION_FAILED';
}

/**
 * One render in a fresh context: navigate (every request through the router), wait for
 * readiness, run the typed actions, optionally screenshot, and snapshot the page as one
 * HTML document. The context is closed in every case.
 */
export async function renderPage(manager: BrowserManager, egress: BrowserEgress, task: RenderTask, outer: AbortSignal,
  meta: { headless: boolean; providerId: BrowserRendering['provider'] }): Promise<RenderResult> {
  const started = Date.now();
  const deadline = started + task.limits.timeoutMs;
  const signal = AbortSignal.any([outer, AbortSignal.timeout(task.limits.timeoutMs)]);
  const counters = { webSockets: 0, downloads: 0, popups: 0, crashed: false };
  let guardBytes = 0;
  const checkTarget = createNavigationGuard(egress, task.policy, (bytes) => { guardBytes += bytes; });
  // Navigation scope (SD-040): while the page loads, every hop is checked; once steps run, only
  // pagination may move the page, and only within the loaded page's origin. A script or a
  // control that navigates anywhere else is refused before anything is fetched.
  const scope = { steps: false, paginating: false, origin: '' };
  const guard: NavigationGuard = async (url, guardSignal) => {
    if (scope.steps && (!scope.paginating || url.origin !== scope.origin)) return 'NAVIGATION_OUT_OF_SCOPE';
    return checkTarget(url, guardSignal);
  };
  const { handler, stats } = createRequestRouter(egress, {
    maxRequests: task.limits.maxRequests, maxBytes: task.limits.maxBytes, maxRedirects: task.limits.maxRedirects,
    maxResponseBytes: task.limits.maxResponseBytes, loadImages: task.options.loadImages === true,
    observeResponses: task.options.observeResponses === true,
  }, signal, guard);
  let readiness: ReadinessReport = { ready: false, basis: 'stopped', waitedMs: 0, probes: 0, placeholderSeen: false };
  const actions: ActionReport[] = [];
  let snapshot: SnapshotResult | undefined;
  let screenshot: Buffer | undefined;
  let browserVersion = 'unknown';

  const rendering = (): BrowserRendering => ({
    provider: meta.providerId, browserVersion, headless: meta.headless,
    readiness: { ready: readiness.ready, basis: readiness.basis, waitedMs: readiness.waitedMs, placeholderSeen: readiness.placeholderSeen },
    network: { requests: stats.requests, fulfilled: stats.fulfilled, bytes: stats.bytes + guardBytes, redirects: stats.redirects,
      blocked: { ...stats.blocked } as Record<string, number>, webSockets: counters.webSockets, downloads: counters.downloads, popups: counters.popups },
    snapshot: {
      truncated: snapshot?.truncated ?? false, shadowRoots: snapshot?.shadowRoots ?? 0,
      framesInlined: snapshot?.frames.filter((frame) => frame.inlined).length ?? 0,
      framesSkipped: snapshot?.frames.filter((frame) => !frame.inlined).length ?? 0,
      observedResponses: snapshot?.observedResponses ?? 0, collectedRecords: snapshot?.collectedRecords ?? 0,
    },
    actions: actions.map(({ type, status, steps, stopReason, records }) => ({ type, status, steps, stopReason: stopReason.slice(0, 60),
      ...(records !== undefined && { records }) })),
    screenshot: !!screenshot, durationMs: Date.now() - started,
  });
  const fail = (code: string): RenderResult => ({ ok: false, code, rendering: rendering() });

  let lease;
  try {
    lease = await manager.acquireContext({ orgId: task.orgId, taskId: task.taskId }, DEFAULT_CONTEXT, signal);
  } catch (error) {
    const code = (error as { code?: string }).code;
    return fail(outer.aborted ? 'CANCELLED' : signal.aborted ? 'RENDER_TIMEOUT' : code ?? 'BROWSER_UNAVAILABLE');
  }
  browserVersion = manager.health().version ?? 'unknown';
  let raw: BrowserPage | undefined;
  try {
    raw = await race(lease.context.newPage(), signal);
    const page = guardPage(raw, signal);
    page.onWebSocket(() => { counters.webSockets++; });
    page.onDownload(() => { counters.downloads++; });
    page.onPopup(() => { counters.popups++; });
    page.onCrash(() => { counters.crashed = true; });
    await page.setRequestHandler(handler);
    // Redirect hops come back from the router (pendingRedirect) and are navigated here, each
    // one through the router and its guard; the router's redirect budget bounds the loop.
    let navigated = false;
    let target = task.url;
    for (;;) {
      stats.pendingRedirect = undefined;
      navigated = true;
      try {
        await page.goto(target, Math.max(1_000, Math.min(30_000, deadline - Date.now())));
      } catch {
        navigated = false;
      }
      const next = stats.pendingRedirect as string | undefined;
      if (!next || stats.navigationStop || signal.aborted || counters.crashed) break;
      target = next;
    }
    if (counters.crashed) return fail('BROWSER_CRASHED');
    if (stats.navigationStop && !stats.documents.length) return fail(stats.navigationStop);
    const documentResponse = stats.documents.at(-1);
    if (!documentResponse) return fail(navigationFailure(stats, signal, outer));
    const readable = navigated && documentResponse.status >= 200 && documentResponse.status < 300 && !documentResponse.challenge;
    const collector = new RecordCollector();
    if (readable) {
      readiness = await waitForReadiness(page.mainFrame(), {
        ...DEFAULT_READINESS, ...(task.options.waitFor && { selector: task.options.waitFor }),
        timeoutMs: Math.min(task.options.readinessTimeoutMs ?? DEFAULT_READINESS.timeoutMs, Math.max(0, deadline - Date.now() - 2_000)),
      }, signal, () => recentInFlight(stats));
      scope.steps = true;
      scope.origin = new URL(documentResponse.url).origin;
      for (const action of task.options.actions ?? []) {
        if (signal.aborted || Date.now() >= deadline - 1_000) break;
        scope.paginating = action.type === 'paginate';
        actions.push(await runAction(action, {
          page, signal, deadline: deadline - 1_000, inFlight: () => recentInFlight(stats), collector,
          settle: { stableMs: 400, pollMs: 150, minTextLength: 0 },
        }));
      }
    }
    if (outer.aborted) return fail('CANCELLED');
    if (signal.aborted) return fail('RENDER_TIMEOUT');
    if (readable && task.options.screenshot) {
      const image = await page.screenshot().catch(() => undefined);
      if (image && image.length <= MAX_SCREENSHOT_BYTES) screenshot = image;
    }
    // Records gathered while scrolling or paging that the page no longer shows are added once.
    let collected: string[] = [];
    const recordSelector = [...(task.options.actions ?? [])].reverse()
      .map((action) => ('recordSelector' in action ? action.recordSelector : undefined)).find(Boolean);
    if (recordSelector && collector.size) {
      const current = new Set((await page.mainFrame().evaluate(collectInPage, { selector: recordSelector, max: 2000, maxChars: 20_000 }))
        .map((record) => record.key));
      collected = collector.entries().filter(([key]) => !current.has(key)).map(([, html]) => html);
    }
    snapshot = await takeSnapshot(page.mainFrame(), DEFAULT_SNAPSHOT_LIMITS, { observed: stats.observed, collected });
    if (counters.crashed) return fail('BROWSER_CRASHED');
    let finalUrl = documentResponse.url;
    try {
      const current = new URL(page.url());
      if (current.protocol === 'http:' || current.protocol === 'https:') finalUrl = current.href;
    } catch {
      // keep the document's address
    }
    return {
      ok: true, finalUrl, status: documentResponse.status, contentType: documentResponse.contentType, challenge: documentResponse.challenge,
      html: snapshot.html, redirects: stats.navigationRedirects.slice(0, 20), rendering: rendering(),
      ...(screenshot && { screenshotBase64: screenshot.toString('base64') }),
    };
  } catch {
    if (counters.crashed) return fail('BROWSER_CRASHED');
    if (outer.aborted) return fail('CANCELLED');
    if (signal.aborted) return fail('RENDER_TIMEOUT');
    return fail('RENDER_FAILED');
  } finally {
    // A renderer stuck in a script may never acknowledge close; the context release below kills it if needed.
    await Promise.race([raw?.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 2_000))]);
    await manager.releaseContext(lease, task.orgId).catch(() => undefined);
  }
}
