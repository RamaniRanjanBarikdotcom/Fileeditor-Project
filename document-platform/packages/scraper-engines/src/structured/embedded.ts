import type { DiscoveredField, ExtractionRequest, ExtractionWarning, JsonValue } from '@docconv/scraper-core';
import type { RecordBuilder } from '../builder';
import { coerce } from '../html/fields';
import type { CheerioAPI, Element } from '../dom';
import { LimitExceededError, truncate, type ExtractionLimits } from '../limits';
import { evaluateJsonPath, isJsonObject, isSensitiveKey, parseJsonSafely, unwrapScriptJson } from '../safe-json';
import { fieldKeyFrom } from '../values';
import type { JsonLdBlock } from './readers';

export interface EmbeddedBlock {
  name: string;
  kind: 'script-json' | 'next-data' | 'state-assignment';
  data: JsonValue;
  chars: number;
  locator: string;
}

/** `window.__STATE__ = {…};` and `window.__STATE__ = JSON.parse("…");`, nothing else. */
const ASSIGNMENT = /^\s*(?:window|self|globalThis)\.([A-Za-z_$][\w$]{0,63})\s*=\s*([\s\S]+?)\s*;?\s*$/;

/**
 * Application state embedded as data: <script type="application/json"> (including
 * __NEXT_DATA__) and whole-script assignments of a JSON literal to a window
 * property. Read with JSON.parse only: no script is evaluated, and a script that
 * is anything more than such an assignment is ignored.
 */
export function readEmbeddedJson($: CheerioAPI, limits: ExtractionLimits, warnings: ExtractionWarning[]): EmbeddedBlock[] {
  const blocks: EmbeddedBlock[] = [];
  const scripts = $('script').toArray() as Element[];
  for (const [position, script] of scripts.entries()) {
    if (blocks.length >= limits.maxJsonBlocks) break;
    const type = (script.attribs?.type ?? '').trim().toLowerCase();
    const id = script.attribs?.id ?? '';
    const body = $(script).text();
    let candidate: string | null = null;
    let kind: EmbeddedBlock['kind'] = 'script-json';
    let name = id || `script_${position + 1}`;
    if (type === 'application/json' || type === 'text/json') {
      candidate = unwrapScriptJson(body);
      if (id === '__NEXT_DATA__') kind = 'next-data';
    } else if ((!type || type === 'text/javascript' || type === 'application/javascript' || type === 'module') && !script.attribs?.src && body.length <= limits.maxJsonChars + 200) {
      const match = ASSIGNMENT.exec(body);
      if (!match) continue;
      let literal = match[2]!;
      const wrapped = /^JSON\.parse\(\s*("(?:[^"\\]|\\.)*")\s*\)$/.exec(literal);
      if (wrapped) {
        try {
          literal = JSON.parse(wrapped[1]!) as string;
        } catch {
          continue;
        }
      }
      if (!/^[{[]/.test(literal.trim())) continue;
      candidate = literal;
      kind = 'state-assignment';
      name = match[1]!;
    }
    if (candidate === null || !candidate.trim()) continue;
    try {
      const data = parseJsonSafely(candidate, limits);
      blocks.push({ name: truncate(name, 100), kind, data, chars: candidate.length, locator: id ? `script#${id}` : `script:nth-of-type(${position + 1})` });
    } catch (error) {
      warnings.push(error instanceof LimitExceededError
        ? { code: 'EMBEDDED_JSON_TOO_LARGE', message: `Embedded data ${truncate(name, 60)}: ${error.message}` }
        : { code: 'EMBEDDED_JSON_INVALID', message: `Embedded data ${truncate(name, 60)} is not valid JSON and was skipped.` });
    }
  }
  return blocks;
}

/** A summary record per block: its name, kind, size and top-level keys. Values are not copied. */
export function summarizeEmbedded(blocks: EmbeddedBlock[], builder: RecordBuilder): void {
  blocks.forEach((block, index) => {
    const keys = isJsonObject(block.data) ? Object.keys(block.data).filter((key) => !isSensitiveKey(key)).slice(0, 50) : [];
    builder.record(`sd:embedded:${index + 1}`, { group: 'embedded-json', entityType: block.kind })
      .set('name', block.name, { method: 'embedded-json', locator: block.locator })
      .set('kind', block.kind, { method: 'embedded-json', locator: block.locator })
      .set('size_chars', block.chars, { method: 'embedded-json', locator: block.locator })
      .set('top_level_keys', keys, { method: 'embedded-json', locator: block.locator, note: 'Keys only; values are read through JSON-path fields.' })
      .set('type', Array.isArray(block.data) ? 'array' : typeof block.data === 'object' && block.data !== null ? 'object' : typeof block.data,
        { method: 'embedded-json', locator: block.locator });
  });
}

interface Root {
  data: JsonValue;
  label: string;
  method: 'json-ld' | 'embedded-json';
}

/** JSON-path roots: each top-level JSON-LD entity, then each embedded block. */
export function jsonRoots(jsonLd: JsonLdBlock[], embedded: EmbeddedBlock[]): Root[] {
  const roots: Root[] = [];
  for (const block of jsonLd) {
    const data = block.data;
    const entries = Array.isArray(data) ? data : isJsonObject(data) && Array.isArray(data['@graph']) ? data['@graph'] : [data];
    const prefix = Array.isArray(data) ? `jsonld[${block.index}]` : isJsonObject(data) && Array.isArray(data['@graph']) ? `jsonld[${block.index}]["@graph"]` : `jsonld[${block.index}]`;
    entries.forEach((entry, position) => roots.push({ data: entry, label: entries.length > 1 || Array.isArray(data) || prefix.includes('@graph') ? `${prefix}[${position}]` : prefix, method: 'json-ld' }));
  }
  for (const block of embedded) roots.push({ data: block.data, label: `${block.locator}`, method: 'embedded-json' });
  return roots;
}

/**
 * Custom fields with JSON-path sources, evaluated over every root. One distinct
 * value is observed; several distinct values are kept as a conflict, never
 * resolved by picking one. Paths into sensitive keys are refused.
 */
export function extractJsonPathFields(request: ExtractionRequest, roots: Root[], builder: RecordBuilder, base: string,
  limits: ExtractionLimits, warnings: ExtractionWarning[]): void {
  const fields = (request.schema?.fields ?? []).filter((field) => field.source?.kind === 'json-path');
  if (!fields.length) return;
  const record = builder.record('sd:custom:1', { group: 'custom' });
  for (const field of fields) {
    if (field.source?.kind !== 'json-path') continue;
    const path = field.source.path;
    if (path.split(/[.[\]]/).some((segment) => segment && isSensitiveKey(segment))) {
      warnings.push({ code: 'SENSITIVE_PATH_REFUSED', message: `${field.key}: values under credential-like keys are never extracted.` });
      record.missing(field.key, 'The path names a credential-like key.');
      continue;
    }
    const candidates: Array<{ value: JsonValue; locator: string; method: 'json-ld' | 'embedded-json'; raw: string; valid: boolean }> = [];
    for (const root of roots) {
      const matches = evaluateJsonPath(root.data, path).filter((match) => match.value !== null && match.value !== '');
      if (!matches.length) continue;
      const values = matches.slice(0, 100).map((match) => {
        if (typeof match.value === 'string') {
          const coerced = coerce(match.value, field.type, base, limits.maxFieldChars);
          return { value: coerced.value, valid: coerced.valid, raw: match.value };
        }
        if (typeof match.value === 'number' && (field.type === 'integer' ? Number.isInteger(match.value) : true)) {
          return { value: match.value, valid: field.type !== 'boolean' && field.type !== 'url' && field.type !== 'date', raw: String(match.value) };
        }
        if (typeof match.value === 'boolean') return { value: match.value, valid: field.type === 'boolean', raw: String(match.value) };
        return { value: match.value, valid: field.type === 'string' || field.type === 'text', raw: truncate(JSON.stringify(match.value), 200) };
      });
      const value = path.includes('[*]') ? values.map((item) => item.value) : values[0]!.value;
      candidates.push({ value, locator: `${root.label} ${path}`, method: root.method, raw: values.map((item) => item.raw).join(' | '), valid: values.every((item) => item.valid) });
    }
    if (!candidates.length) {
      record.missing(field.key, 'No JSON-LD entity or embedded data has this path.', path);
      continue;
    }
    const distinct = [...new Map(candidates.map((candidate) => [JSON.stringify(candidate.value), candidate])).values()];
    if (distinct.length === 1) {
      const [only] = distinct;
      record.set(field.key, only!.value, { method: only!.method, locator: only!.locator, raw: only!.raw,
        ...(!only!.valid && { status: 'invalid' as const, note: `The value is not a valid ${field.type}.` }),
        ...(candidates.length > 1 && only!.valid && { note: `${candidates.length} sources give this value.` }) });
    } else {
      record.conflict(field.key, distinct.slice(0, 10).map((candidate) => ({ value: candidate.value, source: { method: candidate.method, locator: candidate.locator, raw: candidate.raw } })));
      warnings.push({ code: 'FIELD_CANDIDATE_CONFLICT', message: `${field.key}: ${distinct.length} different values were found; all are kept for review.` });
    }
  }
}

/** Object paths with product-like or article-like keys, suggested as JSON-path fields. */
export function discoverJsonPaths(roots: Root[], add: (field: Omit<DiscoveredField, 'key'> & { key: string | null }) => void): void {
  const interesting = /^(?:name|title|headline|price|lowPrice|highPrice|priceCurrency|currency|sku|gtin\d*|mpn|brand|availability|description|ratingValue|reviewCount|datePublished|author|image|url)$/;
  for (const root of roots.slice(0, 20)) {
    const queue: Array<{ value: JsonValue; path: string; depth: number }> = [{ value: root.data, path: '$', depth: 0 }];
    let visited = 0;
    while (queue.length && visited < 2000) {
      const { value, path, depth } = queue.shift()!;
      visited++;
      if (Array.isArray(value)) {
        if (depth < 6 && value.length) queue.push({ value: value[0]!, path: `${path}[0]`, depth: depth + 1 });
        continue;
      }
      if (!isJsonObject(value)) continue;
      for (const [key, item] of Object.entries(value)) {
        if (isSensitiveKey(key) || !/^[A-Za-z_][\w-]{0,63}$/.test(key)) continue;
        const childPath = `${path}.${key}`;
        if (interesting.test(key) && (typeof item === 'string' || typeof item === 'number') && String(item).length) {
          const type = typeof item === 'number' || /price/i.test(key) ? 'number' : 'string';
          add({ key: fieldKeyFrom(key), label: key, source: 'structured-data',
            reason: `${root.method === 'json-ld' ? 'JSON-LD' : 'Embedded data'} at ${truncate(root.label, 80)}.`, sample: String(item),
            locator: `${root.label} ${childPath}`, suggested: { key: 'x', type, required: false, source: { kind: 'json-path', path: childPath } } });
        } else if (depth < 6 && typeof item === 'object' && item !== null) {
          queue.push({ value: item, path: childPath, depth: depth + 1 });
        }
      }
    }
  }
}
