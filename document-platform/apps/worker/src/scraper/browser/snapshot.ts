/// <reference lib="dom" />
// Functions named *InPage run inside the browser (DOM types); everything else runs in Node.
import { randomBytes } from 'node:crypto';
import type { BrowserFrame } from './contract';
import type { ObservedResponse } from './router';

export interface SnapshotLimits {
  /** Characters of HTML for the whole snapshot, frames included. */
  maxChars: number;
  maxNodes: number;
  /** Child frames inlined in total, and how deep. */
  maxFrames: number;
  maxFrameDepth: number;
}

export const DEFAULT_SNAPSHOT_LIMITS: SnapshotLimits = { maxChars: 4_000_000, maxNodes: 100_000, maxFrames: 10, maxFrameDepth: 2 };

export interface SerializedDocument { html: string; truncated: boolean; nodes: number; shadowRoots: number }

/**
 * Runs inside the page (and inside each frame). Self-contained on purpose: it is sent to
 * the browser as source, so it must not refer to anything outside its own body.
 * Open shadow roots are flattened into `<div data-scraper-shadow-root="open">` before the
 * host's light children; an <iframe> marked with data-scraper-frame-id becomes a slot the
 * caller fills with that frame's own snapshot. Event handler attributes and comments are
 * left out; scripts keep their text (data blocks are read by the extractors).
 */
export function serializeInPage(options: { maxChars: number; maxNodes: number; slotPrefix: string }): SerializedDocument {
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const RAW = new Set(['script', 'style']);
  const parts: string[] = [];
  let length = 0;
  let nodes = 0;
  let shadowRoots = 0;
  let truncated = false;
  const push = (text: string) => {
    if (truncated) return;
    if (length + text.length > options.maxChars) { truncated = true; return; }
    parts.push(text);
    length += text.length;
  };
  const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escapeAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const walk = (node: Node, depth: number): void => {
    if (truncated || depth > 400) return;
    if (++nodes > options.maxNodes) { truncated = true; return; }
    if (node.nodeType === 3) {
      const parent = node.parentNode as Element | null;
      const raw = parent && parent.nodeType === 1 && RAW.has(parent.localName);
      const text = node.nodeValue ?? '';
      push(raw ? text.replace(/<\/(script|style)/gi, '<\\/$1') : escapeText(text));
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const name = element.localName;
    const slot = (name === 'iframe' || name === 'frame') ? element.getAttribute('data-scraper-frame-id') : null;
    if (slot && slot.startsWith(options.slotPrefix)) {
      const src = element.getAttribute('src') ?? '';
      push(`<div data-scraper-frame="${escapeAttribute(src)}" data-scraper-frame-slot="${escapeAttribute(slot)}"></div>`);
      return;
    }
    let open = `<${name}`;
    for (const attribute of Array.from(element.attributes)) {
      const attributeName = attribute.name.toLowerCase();
      if (attributeName.startsWith('on') || attributeName === 'srcdoc' || attributeName === 'data-scraper-frame-id') continue;
      open += ` ${attribute.name}="${escapeAttribute(attribute.value)}"`;
    }
    push(`${open}>`);
    if (VOID.has(name)) return;
    if (name !== 'template') {
      const shadow = (element as HTMLElement).shadowRoot;
      if (shadow) {
        shadowRoots++;
        push('<div data-scraper-shadow-root="open">');
        for (const child of Array.from(shadow.childNodes)) walk(child, depth + 1);
        push('</div>');
      }
      for (const child of Array.from(element.childNodes)) walk(child, depth + 1);
    }
    push(`</${name}>`);
  };
  push('<!DOCTYPE html>');
  if (document.documentElement) walk(document.documentElement, 0);
  return { html: parts.join(''), truncated, nodes, shadowRoots };
}

export interface FrameReport { url: string; depth: number; inlined: boolean; reason?: string }

export interface SnapshotResult {
  html: string;
  truncated: boolean;
  nodes: number;
  shadowRoots: number;
  frames: FrameReport[];
  observedResponses: number;
  collectedRecords: number;
}

const escapeAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * The rendered page as one HTML document for the extraction engines: the main
 * frame, child frames inlined at their <iframe> (bounded), observed JSON responses
 * as data blocks, and records collected during scrolling or pagination that the
 * page no longer shows.
 */
export async function takeSnapshot(main: BrowserFrame, limits: SnapshotLimits, extras: {
  observed: ObservedResponse[]; collected: string[];
}): Promise<SnapshotResult> {
  const slotPrefix = `f${randomBytes(6).toString('hex')}-`;
  const frames: FrameReport[] = [];
  const contents = new Map<string, string>();
  let budget = limits.maxChars;
  let totalNodes = 0;
  let shadowRoots = 0;
  let truncated = false;

  const visit = async (frame: BrowserFrame, depth: number): Promise<void> => {
    for (const child of frame.childFrames()) {
      const url = child.url();
      if (depth + 1 > limits.maxFrameDepth) { frames.push({ url, depth: depth + 1, inlined: false, reason: 'depth limit' }); continue; }
      if (contents.size >= limits.maxFrames) { frames.push({ url, depth: depth + 1, inlined: false, reason: 'frame limit' }); continue; }
      const id = `${slotPrefix}${contents.size}`;
      try {
        if (!await child.markOwnerElement(id)) { frames.push({ url, depth: depth + 1, inlined: false, reason: 'no owner element' }); continue; }
        await visit(child, depth + 1);
        const serialized = await child.evaluate(serializeInPage, { maxChars: Math.max(0, Math.floor(budget / 4)), maxNodes: limits.maxNodes, slotPrefix });
        budget -= serialized.html.length;
        totalNodes += serialized.nodes;
        shadowRoots += serialized.shadowRoots;
        truncated ||= serialized.truncated;
        const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(serialized.html)?.[1] ?? serialized.html.replace(/^<!DOCTYPE html>/i, '');
        contents.set(id, body);
        frames.push({ url, depth: depth + 1, inlined: true });
      } catch {
        frames.push({ url, depth: depth + 1, inlined: false, reason: 'frame not readable' });
      }
    }
  };
  await visit(main, 0);
  const top = await main.evaluate(serializeInPage, { maxChars: Math.max(1024, budget), maxNodes: limits.maxNodes, slotPrefix });
  totalNodes += top.nodes;
  shadowRoots += top.shadowRoots;
  truncated ||= top.truncated;

  // Fill frame slots, innermost content first (a frame's own slots are filled before it is inserted).
  const fill = (html: string, depth = 0): string => html.replace(
    new RegExp(`(<div data-scraper-frame="[^"]*" data-scraper-frame-slot="(${slotPrefix}\\d+)">)(</div>)`, 'g'),
    (_match, open: string, id: string, close: string) => {
      const content = contents.get(id);
      return content === undefined || depth > limits.maxFrameDepth ? `${open}${close}` : `${open}${fill(content, depth + 1)}${close}`;
    });
  let html = fill(top.html);

  const additions: string[] = [];
  extras.observed.forEach((response, index) => {
    // Raw text: the structured-data engine parses it with its JSON limits and redaction.
    const body = response.body.replace(/<\/(script)/gi, '<\\/$1');
    additions.push(`<script type="application/json" id="observed_response_${index + 1}" data-scraper-observed-url="${escapeAttribute(response.url)}">${body}</script>`);
  });
  if (extras.collected.length) {
    additions.push(`<div data-scraper-collected="records">${extras.collected.join('')}</div>`);
  }
  if (additions.length) {
    const insert = additions.join('');
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${insert}</body>`) : html + insert;
  }
  if (html.length > limits.maxChars) {
    html = html.slice(0, limits.maxChars);
    truncated = true;
  }
  return { html, truncated, nodes: totalNodes, shadowRoots, frames, observedResponses: extras.observed.length, collectedRecords: extras.collected.length };
}
