import type { JsonValue } from '@docconv/scraper-core';
import { cssPath, elementText, type CheerioAPI, type Element } from '../dom';
import { LimitExceededError, type ExtractionLimits } from '../limits';
import { isJsonObject, parseJsonSafely, unwrapScriptJson } from '../safe-json';
import { resolveHttpUrl } from '../values';
import { fromJsonLd, termOf, type SdNode, type SdValue } from './nodes';

export interface JsonLdBlock {
  index: number;
  data: JsonValue;
  /** Top-level entities: the block itself, its array items or its @graph. */
  roots: SdValue[];
}

export interface ReadIssue {
  code: string;
  message: string;
}

/**
 * Every <script type="application/ld+json"> block, parsed with JSON.parse only.
 * @context is never fetched: terms are read as schema.org names. A malformed or
 * oversized block is reported and skipped; the others are still read.
 */
export function readJsonLd($: CheerioAPI, limits: ExtractionLimits, issues: ReadIssue[]): JsonLdBlock[] {
  const blocks: JsonLdBlock[] = [];
  const scripts = $('script').toArray().filter((node) => /^application\/ld\+json\b/i.test(((node as Element).attribs?.type ?? '').trim())) as Element[];
  if (scripts.length > limits.maxJsonBlocks) issues.push({ code: 'JSON_LD_LIMIT_REACHED', message: `Only the first ${limits.maxJsonBlocks} JSON-LD blocks were read.` });
  scripts.slice(0, limits.maxJsonBlocks).forEach((script, index) => {
    let data: JsonValue;
    try {
      data = parseJsonSafely(unwrapScriptJson($(script).text()), limits);
    } catch (error) {
      issues.push(error instanceof LimitExceededError
        ? { code: 'JSON_LD_TOO_LARGE', message: `JSON-LD block ${index + 1}: ${error.message}` }
        : { code: 'JSON_LD_INVALID', message: `JSON-LD block ${index + 1} is not valid JSON and was skipped.` });
      return;
    }
    if (!schemaOrgContext(data)) {
      issues.push({ code: 'JSON_LD_CONTEXT_UNSUPPORTED', message: `JSON-LD block ${index + 1} uses a vocabulary other than schema.org and was skipped.` });
      return;
    }
    const locator = `jsonld[${index}]`;
    let roots: SdValue[];
    if (Array.isArray(data)) roots = fromJsonLd(data, locator, 0, limits.maxJsonDepth);
    else if (isJsonObject(data) && Array.isArray(data['@graph'])) roots = fromJsonLd(data['@graph'], `${locator}["@graph"]`, 0, limits.maxJsonDepth);
    else roots = fromJsonLd(data, locator, 0, limits.maxJsonDepth);
    blocks.push({ index, data, roots });
  });
  return blocks;
}

const SCHEMA_ORG = /^https?:\/\/schema\.org\/?$/i;

/**
 * Whether a block's top-level @context means schema.org. Contexts are never
 * fetched, so a vocabulary given only by another URL cannot be read safely; a
 * block without @context is read as schema.org, as search engines do.
 */
function schemaOrgContext(data: JsonValue): boolean {
  const roots = Array.isArray(data) ? data : [data];
  return roots.every((root) => {
    if (!isJsonObject(root) || !('@context' in root)) return true;
    const contexts = Array.isArray(root['@context']) ? root['@context'] : [root['@context']];
    return contexts.some((context) => (typeof context === 'string' && SCHEMA_ORG.test(context.trim()))
      || (isJsonObject(context) && typeof context['@vocab'] === 'string' && SCHEMA_ORG.test(context['@vocab'].trim())));
  });
}

/** The value of a microdata property element (HTML Living Standard, itemprop value rules). */
function microdataValue($: CheerioAPI, element: Element, base: string): string {
  const attributes = element.attribs ?? {};
  switch (element.name) {
    case 'meta': return attributes.content ?? '';
    case 'audio': case 'embed': case 'iframe': case 'img': case 'source': case 'track': case 'video':
      return resolveHttpUrl(attributes.src, base) ?? '';
    case 'a': case 'area': case 'link': return resolveHttpUrl(attributes.href, base) ?? '';
    case 'object': return resolveHttpUrl(attributes.data, base) ?? '';
    case 'data': case 'meter': return attributes.value ?? '';
    case 'time': return attributes.datetime ?? elementText(element);
    default: return attributes.content ?? elementText(element);
  }
}

/** Microdata items (itemscope/itemtype/itemprop/itemid, with bounded itemref). */
export function readMicrodata($: CheerioAPI, base: string, limits: ExtractionLimits): SdNode[] {
  const build = (scope: Element, depth: number, seen: Set<Element>): SdNode => {
    const node: SdNode = {
      kind: 'node', method: 'microdata', props: new Map(), locator: cssPath($, scope) ?? '[itemscope]',
      types: (scope.attribs?.itemtype ?? '').split(/\s+/).filter(Boolean).map(termOf).slice(0, 10),
      ...(scope.attribs?.itemid && { id: scope.attribs.itemid.slice(0, 500) }),
    };
    seen.add(scope);
    const roots: Element[] = [scope];
    for (const id of (scope.attribs?.itemref ?? '').split(/\s+/).filter(Boolean).slice(0, 20)) {
      const referenced = $('[id]').filter((_index, element) => (element as Element).attribs?.id === id).get(0) as Element | undefined;
      if (referenced && !seen.has(referenced)) roots.push(referenced);
    }
    const visit = (element: Element): void => {
      for (const child of element.children ?? []) {
        if (child.type !== 'tag') continue;
        const childElement = child as Element;
        const names = (childElement.attribs?.itemprop ?? '').split(/\s+/).filter(Boolean).map(termOf);
        const nested = 'itemscope' in (childElement.attribs ?? {});
        if (names.length) {
          const value: SdValue = nested && depth < limits.maxJsonDepth && !seen.has(childElement)
            ? build(childElement, depth + 1, seen)
            : microdataValue($, childElement, base);
          for (const name of names) node.props.set(name, [...(node.props.get(name) ?? []), value].slice(0, 200));
        }
        if (!nested) visit(childElement);
      }
    };
    for (const root of roots) {
      if (root !== scope) {
        const names = (root.attribs?.itemprop ?? '').split(/\s+/).filter(Boolean).map(termOf);
        for (const name of names) node.props.set(name, [...(node.props.get(name) ?? []), microdataValue($, root, base)]);
      }
      visit(root);
    }
    return node;
  };
  const tops = ($('[itemscope]').toArray() as Element[]).filter((element) => !('itemprop' in (element.attribs ?? {})));
  return tops.slice(0, limits.maxEntities).map((scope) => build(scope, 0, new Set()));
}

/** RDFa Lite with the schema.org vocabulary (vocab, typeof, property, resource). */
export function readRdfa($: CheerioAPI, base: string, limits: ExtractionLimits): SdNode[] {
  const inSchemaVocab = (element: Element): boolean => {
    for (let current: Element | null = element; current && current.type === 'tag'; current = current.parent as Element | null) {
      const vocab = current.attribs?.vocab;
      if (vocab !== undefined) return /schema\.org/i.test(vocab);
    }
    return false;
  };
  const valueOf = (element: Element): string => {
    const attributes = element.attribs ?? {};
    if (attributes.content !== undefined) return attributes.content;
    if (attributes.href !== undefined) return resolveHttpUrl(attributes.href, base) ?? '';
    if (attributes.src !== undefined) return resolveHttpUrl(attributes.src, base) ?? '';
    if (attributes.resource !== undefined) return attributes.resource;
    if (element.name === 'time' && attributes.datetime) return attributes.datetime;
    return elementText(element);
  };
  const build = (scope: Element, depth: number): SdNode => {
    const node: SdNode = {
      kind: 'node', method: 'rdfa', props: new Map(), locator: cssPath($, scope) ?? '[typeof]',
      types: (scope.attribs?.typeof ?? '').split(/\s+/).filter(Boolean).map(termOf).slice(0, 10),
      ...(scope.attribs?.resource && { id: scope.attribs.resource.slice(0, 500) }),
    };
    const visit = (element: Element): void => {
      for (const child of element.children ?? []) {
        if (child.type !== 'tag') continue;
        const childElement = child as Element;
        const names = (childElement.attribs?.property ?? '').split(/\s+/).filter(Boolean)
          .filter((name) => !/^(?:og|twitter|fb|article|product|book|profile|music|video):/i.test(name)).map(termOf);
        const nested = childElement.attribs?.typeof !== undefined;
        if (names.length) {
          const value: SdValue = nested && depth < limits.maxJsonDepth ? build(childElement, depth + 1) : valueOf(childElement);
          for (const name of names) node.props.set(name, [...(node.props.get(name) ?? []), value].slice(0, 200));
        }
        if (!nested) visit(childElement);
      }
    };
    visit(scope);
    return node;
  };
  const tops = ($('[typeof]').toArray() as Element[]).filter((element) => element.attribs?.property === undefined
    && (inSchemaVocab(element) || /^(?:schema|sdo):/i.test(element.attribs?.typeof ?? '')));
  return tops.slice(0, limits.maxEntities).map((scope) => build(scope, 0));
}
