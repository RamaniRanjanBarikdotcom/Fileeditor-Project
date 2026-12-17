/// <reference lib="dom" />
// Functions named *InPage run inside the browser (DOM types); everything else runs in Node.
import type { BrowserFrame } from './contract';

export interface ReadinessOptions {
  /** A CSS selector that must hold real (non-placeholder) content. Validated by the caller. */
  selector?: string;
  /** Minimum visible text in the body when no selector is given. */
  minTextLength: number;
  /** How long the page must stay unchanged to count as settled. */
  stableMs: number;
  timeoutMs: number;
  pollMs: number;
}

export const DEFAULT_READINESS: ReadinessOptions = { minTextLength: 1, stableMs: 600, timeoutMs: 15_000, pollMs: 150 };

export interface PageProbe {
  textLength: number;
  elements: number;
  fingerprint: string;
  busy: number;
  placeholders: number;
  selectorFound: boolean;
  selectorReady: boolean;
  selectorPlaceholder: boolean;
}

/**
 * Runs inside the page. Self-contained. A "placeholder" is an element that announces
 * loading (aria-busy, or skeleton/shimmer/placeholder/loading/spinner in its class) or
 * sits inside one; a selector that only matches placeholders is not ready, even when it
 * shares the real element's class.
 */
export function probeInPage(selector: string | null): PageProbe {
  const PLACEHOLDER = /(?:^|[\s_-])(?:skeleton|shimmer|placeholder|loading|spinner|is-loading)(?:$|[\s_-])/i;
  const isPlaceholder = (element: Element | null): boolean => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (node.getAttribute('aria-busy') === 'true') return true;
      const className = typeof (node as HTMLElement).className === 'string' ? (node as HTMLElement).className : '';
      if (PLACEHOLDER.test(className)) return true;
    }
    return false;
  };
  const visible = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };
  const body = document.body;
  const text = body ? (body.innerText || '').replace(/\s+/g, ' ').trim() : '';
  const elements = document.getElementsByTagName('*').length;
  let busy = 0;
  let placeholders = 0;
  for (const element of Array.from(document.querySelectorAll('[aria-busy="true"], [class]')).slice(0, 5000)) {
    if (element.getAttribute('aria-busy') === 'true') { busy++; continue; }
    const className = typeof (element as HTMLElement).className === 'string' ? (element as HTMLElement).className : '';
    if (PLACEHOLDER.test(className) && visible(element)) placeholders++;
  }
  let selectorFound = false;
  let selectorReady = false;
  let selectorPlaceholder = false;
  if (selector) {
    const matches = Array.from(document.querySelectorAll(selector)).slice(0, 200);
    selectorFound = matches.length > 0;
    for (const element of matches) {
      const content = ((element as HTMLElement).innerText || element.textContent || '').trim();
      if (isPlaceholder(element)) { selectorPlaceholder = true; continue; }
      if (content && visible(element)) { selectorReady = true; break; }
    }
  }
  return {
    textLength: text.length, elements, busy, placeholders, selectorFound, selectorReady, selectorPlaceholder,
    fingerprint: `${text.length}:${elements}:${text.slice(0, 64)}:${text.slice(-64)}`,
  };
}

export interface ReadinessReport {
  ready: boolean;
  /** What decided it: the selector, a settled page, or the deadline. */
  basis: 'selector' | 'settled' | 'timeout' | 'stopped';
  waitedMs: number;
  probes: number;
  placeholderSeen: boolean;
  last?: Omit<PageProbe, 'fingerprint'>;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/**
 * Waits until the page is ready, never longer than the timeout or past cancellation.
 * Not a fixed sleep and not global network idle (long-lived connections would keep a
 * page "busy" forever): readiness is the target content, or an unchanged page with no
 * loading markers and no requests waiting for the egress.
 */
export async function waitForReadiness(frame: BrowserFrame, options: ReadinessOptions, signal: AbortSignal,
  inFlight: () => number): Promise<ReadinessReport> {
  const started = Date.now();
  let probes = 0;
  let placeholderSeen = false;
  let stableSince = 0;
  let previous = '';
  let last: PageProbe | undefined;
  const report = (ready: boolean, basis: ReadinessReport['basis']): ReadinessReport => {
    const { fingerprint: _fingerprint, ...summary } = last ?? ({} as PageProbe);
    return { ready, basis, waitedMs: Date.now() - started, probes, placeholderSeen, ...(last && { last: summary }) };
  };
  while (Date.now() - started < options.timeoutMs) {
    if (signal.aborted) return report(false, 'stopped');
    try {
      last = await frame.evaluate(probeInPage, options.selector ?? null);
    } catch {
      // A navigation replaced the document between probes; try again.
      await sleep(options.pollMs, signal);
      continue;
    }
    probes++;
    placeholderSeen ||= last.selectorPlaceholder || last.placeholders > 0;
    if (options.selector) {
      if (last.selectorReady) return report(true, 'selector');
    } else {
      const quiet = last.busy === 0 && last.placeholders === 0 && inFlight() === 0 && last.textLength >= options.minTextLength;
      if (quiet && last.fingerprint === previous) {
        if (!stableSince) stableSince = Date.now();
        if (Date.now() - stableSince >= options.stableMs) return report(true, 'settled');
      } else {
        stableSince = 0;
      }
      previous = last.fingerprint;
    }
    await sleep(options.pollMs, signal);
  }
  return report(false, signal.aborted ? 'stopped' : 'timeout');
}
