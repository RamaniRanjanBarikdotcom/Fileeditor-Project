/// <reference lib="dom" />
// Functions named *InPage run inside the browser (DOM types); everything else runs in Node.
import { randomBytes } from 'node:crypto';
import type { BrowserAction } from '@docconv/scraper-core';
import type { BrowserFrame, BrowserPage } from './contract';
import { waitForReadiness, type ReadinessOptions } from './readiness';

export interface ActionReport {
  type: BrowserAction['type'];
  status: 'done' | 'stopped' | 'refused' | 'failed';
  steps: number;
  stopReason: string;
  records?: number;
}

/** Records collected across scrolling and pagination, keyed so each one is kept once. */
export class RecordCollector {
  private readonly byKey = new Map<string, string>();
  private chars = 0;
  constructor(private readonly maxRecords = 500, private readonly maxChars = 2_000_000) {}
  /** Adds records; returns how many were new. */
  add(records: Array<{ key: string; html: string }>): number {
    let added = 0;
    for (const { key, html } of records) {
      if (this.byKey.has(key) || this.byKey.size >= this.maxRecords || this.chars + html.length > this.maxChars) continue;
      this.byKey.set(key, html);
      this.chars += html.length;
      added++;
    }
    return added;
  }
  get size() { return this.byKey.size; }
  keys() { return new Set(this.byKey.keys()); }
  entries() { return [...this.byKey.entries()]; }
}

/**
 * Runs inside the page. Self-contained. Each matched record gets a stable key: its
 * id, a data-id/data-key/data-sku/data-product-id attribute, its first link, or its
 * text. The record's HTML is returned (bounded) so it survives virtualised lists.
 */
export function collectInPage(options: { selector: string; max: number; maxChars: number }): Array<{ key: string; html: string }> {
  const out: Array<{ key: string; html: string }> = [];
  for (const element of Array.from(document.querySelectorAll(options.selector)).slice(0, options.max)) {
    const keyed = element.id || element.getAttribute('data-id') || element.getAttribute('data-key') || element.getAttribute('data-sku')
      || element.getAttribute('data-product-id') || (element.querySelector('a[href]') as HTMLAnchorElement | null)?.href || '';
    const text = ((element as HTMLElement).innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
    const key = keyed ? `k:${keyed}` : `t:${text.slice(0, 300)}`;
    if (!keyed && !text) continue;
    const html = element.outerHTML.replace(/\s on[a-z]+="[^"]*"/gi, '');
    if (html.length <= options.maxChars) out.push({ key, html });
  }
  return out;
}

/**
 * Runs inside the page. Self-contained. Marks up to `max` visible elements matching the
 * selector with data-scraper-action-id and returns their ids; refuses submit controls,
 * links to non-HTTP destinations and controls whose label names a side effect.
 */
export function markTargetsInPage(options: { selector: string; nonce: string; max: number; allowLinks: boolean }): {
  ids: string[]; refused: string[];
} {
  // Labels that name a purchase, a message, a publication, an account change or another
  // effect beyond reading. Not exhaustive: the router also stops every non-GET request.
  const SIDE_EFFECT = new RegExp('\\b(?:buy|purchase|checkout|check out|add to (?:cart|bag|basket|wishlist|list|favou?rites)|order|pay|'
    + 'subscribe|unsubscribe|sign ?in|log ?in|log ?out|sign ?out|sign ?up|register|join|delete|remove|post|send|message|chat|contact|'
    + 'reply|comment|share|repost|follow|unfollow|like|vote|rate|review|report|invite|submit|publish|upload|save|update|edit|change|'
    + 'settings|account|profile|password|confirm|accept|apply|cancel|reserve|book now|bid|claim|redeem|transfer|withdraw|deposit|'
    + 'donate|install)\\b', 'i');
  const ids: string[] = [];
  const refused: string[] = [];
  let index = 0;
  for (const element of Array.from(document.querySelectorAll(options.selector))) {
    if (ids.length >= options.max) break;
    const html = element as HTMLElement;
    const box = html.getBoundingClientRect();
    const style = getComputedStyle(html);
    if ((box.width === 0 && box.height === 0) || style.display === 'none' || style.visibility === 'hidden') continue;
    if ((html as HTMLButtonElement).disabled || html.getAttribute('aria-disabled') === 'true') { refused.push('disabled'); continue; }
    const tag = html.localName;
    const type = (html.getAttribute('type') || '').toLowerCase();
    const label = `${html.innerText || ''} ${html.getAttribute('aria-label') || ''} ${html.getAttribute('title') || ''} ${(html as HTMLInputElement).value || ''}`;
    const inForm = !!html.closest('form');
    if ((tag === 'input' && ['submit', 'image', 'reset'].includes(type)) || (tag === 'button' && (type === 'submit' || (!type && inForm)))) {
      refused.push('submit control');
      continue;
    }
    if (SIDE_EFFECT.test(label)) { refused.push('side-effect label'); continue; }
    const link = html.closest('a[href]') as HTMLAnchorElement | null;
    if (link) {
      const raw = link.getAttribute('href') || '';
      const inPage = raw.startsWith('#') || link.protocol === 'javascript:';
      if (!inPage && link.protocol !== 'http:' && link.protocol !== 'https:') { refused.push('non-HTTP link'); continue; }
      // Only pagination may follow a link, and only within the page's origin; other actions act on the current page.
      if (!inPage && !options.allowLinks) { refused.push('navigating link'); continue; }
      if (!inPage && link.origin !== location.origin) { refused.push('link to another origin'); continue; }
    }
    const id = `${options.nonce}-${index++}`;
    html.setAttribute('data-scraper-action-id', id);
    ids.push(id);
  }
  return { ids, refused };
}

/** Runs inside the page. Scrolls one viewport; returns whether the page could scroll further. */
export function scrollInPage(): { moved: boolean; atEnd: boolean } {
  const before = window.scrollY;
  window.scrollBy(0, Math.max(200, Math.floor(window.innerHeight * 0.9)));
  const after = window.scrollY;
  const atEnd = after + window.innerHeight >= document.documentElement.scrollHeight - 2;
  return { moved: after > before, atEnd };
}

/** Runs inside the page. Jumps to the end of the document, where infinite lists load their next rows. */
export function scrollToEndInPage(): { moved: boolean } {
  const before = window.scrollY;
  window.scrollTo(0, document.documentElement.scrollHeight);
  return { moved: window.scrollY > before };
}

/** Runs inside the page. Opens closed <details> elements matching the selector (no click, no script). */
export function openDetailsInPage(options: { selector: string; max: number }): number {
  let opened = 0;
  for (const element of Array.from(document.querySelectorAll(options.selector)).slice(0, options.max)) {
    const details = element.localName === 'details' ? element as HTMLDetailsElement : element.closest('details');
    if (details && !details.open) { details.open = true; opened++; }
  }
  return opened;
}

/** Runs inside the page. True when the selector matches something. */
export function existsInPage(selector: string): boolean {
  return document.querySelector(selector) !== null;
}

export interface ActionContext {
  page: BrowserPage;
  signal: AbortSignal;
  deadline: number;
  inFlight: () => number;
  collector: RecordCollector;
  /** Readiness between steps: short and selector-free (the page should settle after each step). */
  settle: Pick<ReadinessOptions, 'stableMs' | 'pollMs' | 'minTextLength'>;
}

const RECORD_SCAN = { max: 500, maxChars: 20_000 };

async function settle(context: ActionContext, timeoutMs = 4_000) {
  const remaining = Math.max(0, context.deadline - Date.now());
  return waitForReadiness(context.page.mainFrame(), { ...context.settle, timeoutMs: Math.min(timeoutMs, remaining) }, context.signal, context.inFlight);
}

function collect(frame: BrowserFrame, selector: string, collector: RecordCollector) {
  return frame.evaluate(collectInPage, { selector, ...RECORD_SCAN }).then((records) => collector.add(records));
}

const stopped = (context: ActionContext) => context.signal.aborted || Date.now() >= context.deadline;

async function clickMarked(context: ActionContext, selector: string, allowLinks: boolean): Promise<'clicked' | 'none' | 'refused'> {
  const nonce = `a${randomBytes(5).toString('hex')}`;
  const { ids, refused } = await context.page.mainFrame().evaluate(markTargetsInPage, { selector, nonce, max: 1, allowLinks });
  if (!ids.length) return refused.length ? 'refused' : 'none';
  await context.page.click(`[data-scraper-action-id="${ids[0]}"]`, Math.min(5_000, Math.max(500, context.deadline - Date.now())));
  return 'clicked';
}

/**
 * Runs one action. Every loop is bounded by its own step limit, the task deadline and
 * cancellation; each returns why it stopped. Partial progress (collected records) is kept.
 */
export async function runAction(action: BrowserAction, context: ActionContext): Promise<ActionReport> {
  const frame = () => context.page.mainFrame();
  const report = (status: ActionReport['status'], steps: number, stopReason: string, records?: number): ActionReport =>
    ({ type: action.type, status, steps, stopReason, ...(records !== undefined && { records }) });
  try {
    switch (action.type) {
      case 'wait-for': {
        const ready = await waitForReadiness(frame(), { selector: action.selector, minTextLength: 0, stableMs: 0, pollMs: 150,
          timeoutMs: Math.min(action.timeoutMs ?? 10_000, Math.max(0, context.deadline - Date.now())) }, context.signal, context.inFlight);
        return ready.ready ? report('done', 1, 'selector-ready') : report('stopped', 1, ready.basis === 'stopped' ? 'cancelled' : 'timeout');
      }
      case 'scroll': {
        const steps = action.steps ?? 5;
        for (let step = 1; step <= steps; step++) {
          if (stopped(context)) return report('stopped', step - 1, 'deadline');
          const { moved, atEnd } = await frame().evaluate(scrollInPage, undefined);
          await settle(context, 2_000);
          if (!moved || atEnd) return report('done', step, 'end-of-page');
        }
        return report('done', steps, 'step-limit');
      }
      case 'infinite-scroll': {
        const maxSteps = action.maxSteps ?? 10;
        let idle = 0;
        await collect(frame(), action.recordSelector, context.collector);
        for (let step = 1; step <= maxSteps; step++) {
          if (stopped(context)) return report('stopped', step - 1, 'deadline', context.collector.size);
          await frame().evaluate(scrollToEndInPage, undefined);
          await settle(context);
          // Records are kept as they appear, so a list that removes old rows loses nothing.
          const added = await collect(frame(), action.recordSelector, context.collector);
          if (action.endSelector && await frame().evaluate(existsInPage, action.endSelector)) {
            return report('done', step, 'end-marker', context.collector.size);
          }
          idle = added ? 0 : idle + 1;
          if (idle >= 2) return report('done', step, 'no-new-records', context.collector.size);
        }
        return report('done', maxSteps, 'step-limit', context.collector.size);
      }
      case 'load-more': {
        const maxClicks = action.maxClicks ?? 5;
        if (action.recordSelector) await collect(frame(), action.recordSelector, context.collector);
        for (let click = 1; click <= maxClicks; click++) {
          if (stopped(context)) return report('stopped', click - 1, 'deadline', context.collector.size);
          const outcome = await clickMarked(context, action.selector, false);
          if (outcome === 'refused') return report(click === 1 ? 'refused' : 'done', click - 1, 'control-refused', context.collector.size);
          if (outcome === 'none') return report('done', click - 1, 'control-gone', context.collector.size);
          await settle(context);
          if (action.recordSelector) {
            const added = await collect(frame(), action.recordSelector, context.collector);
            if (!added) return report('done', click, 'no-new-records', context.collector.size);
          }
        }
        return report('done', maxClicks, 'click-limit', action.recordSelector ? context.collector.size : undefined);
      }
      case 'paginate': {
        const maxPages = action.maxPages ?? 5;
        const seenPages = new Set<string>();
        await collect(frame(), action.recordSelector, context.collector);
        for (let page = 2; page <= maxPages; page++) {
          if (stopped(context)) return report('stopped', page - 2, 'deadline', context.collector.size);
          seenPages.add(context.page.url());
          const outcome = await clickMarked(context, action.nextSelector, true);
          if (outcome === 'refused') return report(page === 2 ? 'refused' : 'done', page - 2, 'control-refused', context.collector.size);
          if (outcome === 'none') return report('done', page - 2, 'no-next-page', context.collector.size);
          await settle(context, 8_000);
          const added = await collect(frame(), action.recordSelector, context.collector);
          // The same page again (same address and nothing new) means the next control does not advance.
          if (!added) return report('done', page - 1, seenPages.has(context.page.url()) ? 'no-progress' : 'no-new-records', context.collector.size);
        }
        return report('done', maxPages - 1, 'page-limit', context.collector.size);
      }
      case 'expand': {
        const max = action.max ?? 10;
        const opened = await frame().evaluate(openDetailsInPage, { selector: action.selector, max });
        let clicked = 0;
        const nonce = `e${randomBytes(5).toString('hex')}`;
        const { ids, refused } = await frame().evaluate(markTargetsInPage, { selector: `${action.selector}:not(details):not(summary)`, nonce, max: max - opened, allowLinks: false });
        for (const id of ids) {
          if (stopped(context)) return report('stopped', opened + clicked, 'deadline');
          await context.page.click(`[data-scraper-action-id="${id}"]`, 3_000).then(() => { clicked++; }, () => undefined);
        }
        await settle(context, 2_000);
        if (!opened && !clicked && refused.length) return report('refused', 0, 'control-refused');
        return report('done', opened + clicked, opened + clicked ? 'expanded' : 'nothing-to-expand');
      }
      case 'select': {
        // The same checks as a click: visible, enabled, no side-effect label, never a submit control.
        const nonce = `s${randomBytes(5).toString('hex')}`;
        const { ids, refused } = await frame().evaluate(markTargetsInPage, { selector: `${action.selector}`, nonce, max: 1, allowLinks: false });
        if (!ids.length) return report(refused.length ? 'refused' : 'failed', 0, refused.length ? 'control-refused' : 'action-error');
        await context.page.selectOption(`select[data-scraper-action-id="${ids[0]}"]`, action.value,
          Math.min(5_000, Math.max(500, context.deadline - Date.now())));
        await settle(context);
        return report('done', 1, 'selected');
      }
    }
  } catch {
    return report(stopped(context) ? 'stopped' : 'failed', 0, stopped(context) ? 'deadline' : 'action-error');
  }
}
