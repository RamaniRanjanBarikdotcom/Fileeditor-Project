import { load, type CheerioAPI } from 'cheerio/slim';
import { parse as parseSelector, type Selector } from 'css-what';
import type { AnyNode, Document, Element } from 'domhandler';
import { parse as parseHtml } from 'parse5';
import { adapter } from 'parse5-htmlparser2-tree-adapter';
import { LimitExceededError, type ExtractionLimits } from './limits';
import { normalizeText, resolveHttpUrl } from './values';

export type { CheerioAPI, Element, AnyNode };

/** Elements whose content is never page text. */
const NON_TEXT = new Set(['script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math', 'head', 'title']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'li', 'ul', 'ol', 'dl', 'dt', 'dd',
  'table', 'tr', 'td', 'th', 'caption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'blockquote', 'pre', 'figure', 'figcaption',
  'address', 'form', 'fieldset', 'legend', 'details', 'summary', 'tbody', 'thead', 'tfoot']);

export interface LoadedDocument {
  $: CheerioAPI;
  document: Document;
  /** Base for relative URLs: a valid http(s) <base href>, else the final URL. */
  baseUrl: string;
  nodeCount: number;
}

/**
 * Parses HTML with the HTML5 algorithm (parse5), without running scripts or
 * loading anything: the result is inert data. Refuses oversized input.
 */
export function loadDocument(html: string, pageUrl: string, limits: Pick<ExtractionLimits, 'maxHtmlChars' | 'maxNodes'>): LoadedDocument {
  if (html.length > limits.maxHtmlChars) throw new LimitExceededError('maxHtmlChars', 'The page is too large to extract.');
  const document = parseHtml(html, { treeAdapter: adapter, scriptingEnabled: false }) as unknown as Document;
  let nodeCount = 0;
  const stack: AnyNode[] = [...document.children];
  while (stack.length) {
    const node = stack.pop()!;
    nodeCount++;
    if (nodeCount > limits.maxNodes) throw new LimitExceededError('maxNodes', 'The page has too many elements to extract.');
    if ('children' in node && Array.isArray(node.children)) for (const child of node.children) stack.push(child);
  }
  const $ = load(document);
  const baseHref = $('base[href]').first().attr('href');
  const baseUrl = resolveHttpUrl(baseHref, pageUrl) ?? pageUrl;
  return { $, document, baseUrl, nodeCount };
}

/** Text as a reader sees it: no script, style or template content, blocks separated. */
export function elementText(node: AnyNode, options: { skipHidden?: boolean; exclude?: ReadonlySet<AnyNode> } = {}): string {
  const parts: string[] = [];
  const walk = (current: AnyNode, depth: number): void => {
    if (depth > 400) return;
    if (current.type === 'text') { parts.push((current as unknown as { data: string }).data); return; }
    if (current.type !== 'tag' && current.type !== 'root') return;
    if (current.type === 'tag') {
      const element = current as Element;
      if (NON_TEXT.has(element.name)) return;
      if (options.exclude?.has(element)) return;
      if (options.skipHidden && isHidden(element)) return;
      if (BLOCK.has(element.name)) parts.push(' ');
    }
    for (const child of (current as Element).children ?? []) walk(child, depth + 1);
    if (current.type === 'tag' && BLOCK.has((current as Element).name)) parts.push(' ');
  };
  walk(node, 0);
  return normalizeText(parts.join(''));
}

/** Hidden by markup (not by stylesheets, which are not evaluated). */
export function isHidden(element: Element): boolean {
  const attributes = element.attribs ?? {};
  if ('hidden' in attributes) return true;
  if (attributes['aria-hidden'] === 'true') return true;
  const style = (attributes.style ?? '').replace(/\s+/g, '').toLowerCase();
  return style.includes('display:none') || style.includes('visibility:hidden');
}

const SAFE_ID = /^[A-Za-z][\w-]{0,63}$/;

/**
 * A deterministic selector for an element: an ancestor with a unique id, then
 * tag names with :nth-of-type where siblings share the tag. Null if too long.
 */
export function cssPath($: CheerioAPI, element: Element): string | null {
  const segments: string[] = [];
  let current: Element | null = element;
  while (current && current.type === 'tag' && segments.length < 14) {
    const id = current.attribs?.id;
    if (id && SAFE_ID.test(id) && $(`[id="${id}"]`).length === 1) {
      segments.unshift(`#${id}`);
      break;
    }
    const name = current.name.toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(name)) return null;
    const parent: Element | null = current.parent && current.parent.type === 'tag' ? current.parent as Element : null;
    if (name === 'html' || name === 'body') {
      segments.unshift(name);
      break;
    }
    const siblings = ((current.parent as Element | null)?.children ?? []).filter((node): node is Element => node.type === 'tag' && (node as Element).name === current!.name);
    segments.unshift(siblings.length > 1 ? `${name}:nth-of-type(${siblings.indexOf(current) + 1})` : name);
    current = parent;
  }
  const path = segments.join(' > ');
  return path.length <= 512 ? path : null;
}

const ALLOWED_PSEUDOS = new Set(['not', 'is', 'where', 'has', 'matches', 'contains', 'icontains', 'first-child', 'last-child', 'only-child',
  'nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type', 'first-of-type', 'last-of-type', 'only-of-type', 'empty', 'root',
  'checked', 'disabled', 'enabled', 'selected', 'header', 'any-link', 'link', 'scope']);

export class SelectorRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SelectorRejectedError';
  }
}

/**
 * Checks a user selector before it touches the document: it must parse, use only
 * supported pseudo-classes, and stay within size and nesting limits.
 */
export function validateSelector(selector: string, limits: Pick<ExtractionLimits, 'maxSelectorParts' | 'maxSelectorGroups' | 'maxSelectorNesting'>): void {
  if (!selector.trim() || selector.length > 512) throw new SelectorRejectedError('Enter a CSS selector of up to 512 characters.');
  let groups: Selector[][];
  try {
    groups = parseSelector(selector);
  } catch {
    throw new SelectorRejectedError('The selector is not valid CSS.');
  }
  if (!groups.length || groups.some((group) => !group.length)) throw new SelectorRejectedError('The selector is not valid CSS.');
  if (groups.length > limits.maxSelectorGroups) throw new SelectorRejectedError('The selector has too many alternatives.');
  let parts = 0;
  const visit = (list: Selector[][], depth: number): void => {
    if (depth > limits.maxSelectorNesting) throw new SelectorRejectedError('The selector is nested too deeply.');
    for (const group of list) {
      for (const token of group) {
        parts++;
        if (parts > limits.maxSelectorParts) throw new SelectorRejectedError('The selector is too complex.');
        // css-what accepts a non-standard "<" (parent) combinator; browsers and the contract do not.
        if (token.type === 'parent' || token.type === 'column-combinator') throw new SelectorRejectedError('The selector is not valid CSS.');
        if (token.type === 'pseudo-element') throw new SelectorRejectedError('Pseudo-elements are not supported.');
        if (token.type === 'pseudo') {
          if (!ALLOWED_PSEUDOS.has(token.name)) throw new SelectorRejectedError(`:${token.name} is not supported.`);
          if (Array.isArray(token.data)) visit(token.data as Selector[][], depth + 1);
        }
      }
    }
  };
  visit(groups, 0);
}

/** Runs a validated selector; a selector the engine cannot evaluate yields no matches. */
export function selectAll($: CheerioAPI, selector: string, context?: Element): Element[] {
  try {
    const found = context ? $(context).find(selector) : $(selector);
    return found.toArray().filter((node): node is Element => node.type === 'tag');
  } catch {
    throw new SelectorRejectedError('The selector could not be evaluated.');
  }
}

/** Serialises an element without scripts, event handlers, frames or script URLs. */
export function safeOuterHtml($: CheerioAPI, element: Element, maxChars: number): string {
  const clone = $(element).clone();
  clone.find('script, style, iframe, object, embed, template, noscript, link, meta, base, form').remove();
  const scrub = (node: Element): void => {
    for (const name of Object.keys(node.attribs ?? {})) {
      const value = node.attribs[name] ?? '';
      if (/^on/i.test(name) || name === 'style' || name === 'srcdoc' || /^\s*(?:javascript|vbscript|data):/i.test(value)) delete node.attribs[name];
    }
    for (const child of node.children ?? []) if (child.type === 'tag') scrub(child as Element);
  };
  clone.each((_index, node) => { if (node.type === 'tag') scrub(node as Element); });
  const html = $.html(clone) ?? '';
  return html.length <= maxChars ? html : html.slice(0, maxChars);
}

/** All attribute values of an element (lowercased names). */
export function attributes(element: Element): Record<string, string> {
  return element.attribs ?? {};
}

/** Text of an element's own class and id, for heuristics. */
export function classAndId(element: Element): string {
  return `${element.attribs?.class ?? ''} ${element.attribs?.id ?? ''}`.toLowerCase();
}
