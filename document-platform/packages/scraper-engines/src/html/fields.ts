import type { FieldDefinition, FieldExtractMode, JsonValue } from '@docconv/scraper-core';
import type { RecordHandle } from '../builder';
import { SelectorRejectedError, cssPath, elementText, safeOuterHtml, selectAll, validateSelector, type Element } from '../dom';
import { truncate } from '../limits';
import { parseBooleanText, parseIsoDate, parseLocaleNumber, parsePrice, resolveHttpUrl } from '../values';
import { warn, type HtmlContext } from './context';
import { imageSource } from './media';

interface Coerced {
  value: JsonValue;
  valid: boolean;
  raw: string;
}

/** Converts found text to the declared field type; unparseable text is kept as invalid, never guessed. */
export function coerce(raw: string, type: FieldDefinition['type'], base: string, maxChars: number): Coerced {
  const text = truncate(raw, maxChars);
  switch (type) {
    case 'integer': {
      const value = parseLocaleNumber(text);
      return value !== null && Number.isInteger(value) ? { value, valid: true, raw: text } : { value: text, valid: false, raw: text };
    }
    case 'number': {
      const value = parseLocaleNumber(text);
      return value !== null ? { value, valid: true, raw: text } : { value: text, valid: false, raw: text };
    }
    case 'currency': {
      const price = parsePrice(text);
      return price ? { value: price.amount, valid: true, raw: text } : { value: text, valid: false, raw: text };
    }
    case 'boolean': {
      const value = parseBooleanText(text);
      return value !== null ? { value, valid: true, raw: text } : { value: text, valid: false, raw: text };
    }
    case 'url': {
      const value = resolveHttpUrl(text, base);
      return value ? { value, valid: true, raw: text } : { value: text, valid: false, raw: text };
    }
    case 'date': {
      const value = parseIsoDate(text);
      return value ? { value, valid: true, raw: text } : { value: text, valid: false, raw: text };
    }
    default:
      return { value: text, valid: text.length > 0, raw: text };
  }
}

function modeOf(field: FieldDefinition): FieldExtractMode {
  if (field.source?.kind !== 'css') return 'text';
  return field.source.extract ?? (field.source.attribute ? 'attribute' : 'text');
}

/** Reads one matched element in the requested mode. Null when the element has nothing to give. */
function readElement(context: HtmlContext, element: Element, field: FieldDefinition, mode: FieldExtractMode): Coerced | null {
  const { $, baseUrl, limits } = context;
  const source = field.source?.kind === 'css' ? field.source : undefined;
  switch (mode) {
    case 'attribute': {
      const value = source?.attribute ? element.attribs?.[source.attribute] : undefined;
      return value === undefined ? null : coerce(value, field.type, baseUrl, limits.maxFieldChars);
    }
    case 'html': {
      const html = safeOuterHtml($, element, limits.maxHtmlFieldChars);
      return html ? { value: html, valid: true, raw: truncate(html, 200) } : null;
    }
    case 'link': {
      const anchor = element.name === 'a' || element.name === 'area' ? element : ($(element).find('a[href]').first().get(0) as Element | undefined);
      const href = anchor?.attribs?.href;
      if (href === undefined) return null;
      const url = resolveHttpUrl(href, baseUrl);
      return url ? { value: url, valid: true, raw: href } : { value: href, valid: false, raw: href };
    }
    case 'image': {
      const image = imageSource($, element, baseUrl);
      return image ? { value: image.url, valid: true, raw: image.url } : null;
    }
    case 'number': {
      const text = elementText(element) || element.attribs?.content || element.attribs?.value || '';
      if (!text) return null;
      const value = parseLocaleNumber(text);
      return value !== null ? { value, valid: true, raw: text } : { value: truncate(text, limits.maxFieldChars), valid: false, raw: text };
    }
    case 'boolean':
      return { value: true, valid: true, raw: elementText(element).slice(0, 200) };
    default: {
      const text = elementText(element) || (element.name === 'meta' ? element.attribs?.content ?? '' : '')
        || (element.name === 'input' ? element.attribs?.value ?? '' : '');
      return text ? coerce(text, field.type, baseUrl, limits.maxFieldChars) : null;
    }
  }
}

function setField(record: RecordHandle, field: FieldDefinition, values: Coerced[], locator: string, method: 'html-css' | 'meta'): void {
  const valid = values.filter((value) => value.valid);
  const multiple = field.source?.kind === 'css' && field.source.multiple;
  if (!values.length) {
    record.missing(field.key, 'No matching element had a value.', locator);
    return;
  }
  if (!valid.length) {
    const first = values[0]!;
    record.set(field.key, multiple ? values.map((value) => value.value) : first.value, {
      method, locator, raw: first.raw, status: 'invalid', note: `The value is not a valid ${field.type}.`,
    });
    return;
  }
  const raw = valid.map((value) => value.raw).join(' | ');
  record.set(field.key, multiple ? valid.map((value) => value.value) : valid[0]!.value, {
    method, locator, raw, ...(valid.length < values.length && { note: `${values.length - valid.length} match(es) were not a valid ${field.type}.` }),
  });
}

function readMeta(context: HtmlContext, name: string): { value: string; locator: string } | null {
  const { $ } = context;
  for (const attribute of ['name', 'property', 'itemprop', 'http-equiv']) {
    const element = $('meta').filter((_index, node) => ((node as Element).attribs?.[attribute] ?? '').toLowerCase() === name.toLowerCase()).first();
    const content = element.attr('content');
    if (content !== undefined) return { value: content, locator: `meta[${attribute}="${name}"]` };
  }
  return null;
}

/**
 * Custom fields from the request schema: CSS and meta sources here (JSON paths
 * belong to the structured-data engine). One record per record-selector match,
 * or one for the page. Fields not found are recorded as missing, never filled in.
 */
export function extractCustomFields(context: HtmlContext): void {
  const schema = context.request.schema;
  if (!schema) return;
  const fields = schema.fields.filter((field) => field.source?.kind !== 'json-path');
  if (!fields.length) return;
  const { $, limits } = context;
  const rejected = new Set<string>();
  for (const field of fields) {
    if (field.source?.kind !== 'css') continue;
    try {
      validateSelector(field.source.selector, limits);
    } catch (error) {
      rejected.add(field.key);
      warn(context, 'SELECTOR_REJECTED', `${field.key}: ${error instanceof SelectorRejectedError ? error.message : 'invalid selector'}`);
    }
  }
  let containers: Array<Element | null> = [null];
  if (schema.recordSelector) {
    try {
      validateSelector(schema.recordSelector, limits);
      const maxRecords = Math.min(limits.maxRecords, schema.maxRecords ?? limits.maxRecords);
      const matches = selectAll($, schema.recordSelector);
      if (matches.length > maxRecords) warn(context, 'RECORD_LIMIT_REACHED', `Only the first ${maxRecords} of ${matches.length} records were extracted.`);
      containers = matches.slice(0, maxRecords);
      if (!containers.length) {
        warn(context, 'RECORD_SELECTOR_EMPTY', 'The record selector matched nothing on this page.');
        containers = [null];
      }
    } catch (error) {
      warn(context, 'SELECTOR_REJECTED', `Record selector: ${error instanceof SelectorRejectedError ? error.message : 'invalid selector'}`);
      containers = [null];
    }
  }
  containers.forEach((container, index) => {
    const record = context.builder.record(`html:custom:${index + 1}`, { group: 'custom' });
    const containerPath = container ? cssPath($, container) : null;
    for (const field of fields) {
      const source = field.source;
      if (!source) {
        record.missing(field.key, 'The field has no source; add a selector or a meta name.');
        continue;
      }
      if (source.kind === 'meta') {
        const meta = readMeta(context, source.name);
        if (!meta) record.missing(field.key, 'No such meta element.', `meta[name="${source.name}"]`);
        else setField(record, field, [coerce(meta.value, field.type, context.baseUrl, limits.maxFieldChars)], meta.locator, 'meta');
        continue;
      }
      if (source.kind !== 'css') continue;
      if (rejected.has(field.key)) {
        record.missing(field.key, 'The selector was rejected.');
        continue;
      }
      const mode = modeOf(field);
      let matches: Element[];
      try {
        matches = selectAll($, source.selector, container ?? undefined);
      } catch {
        record.missing(field.key, 'The selector could not be evaluated.');
        continue;
      }
      const locator = containerPath ? `${containerPath} ${source.selector}` : source.selector;
      if (mode === 'boolean') {
        record.set(field.key, matches.length > 0, { method: 'html-css', locator,
          note: matches.length ? `${matches.length} element(s) matched.` : 'No element matched, so the value is false.' });
        continue;
      }
      const chosen = source.multiple ? matches.slice(0, 100) : matches.slice(0, 1);
      const values = chosen.map((element) => readElement(context, element, field, mode)).filter((value): value is Coerced => value !== null);
      setField(record, field, values, locator, 'html-css');
    }
  });
}
