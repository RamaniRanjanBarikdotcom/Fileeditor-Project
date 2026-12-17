import { cssSelectorSchema, type DiscoveredField, type FieldDefinition } from '@docconv/scraper-core';
import { cssPath, elementText, isHidden, type Element } from '../dom';
import { truncate } from '../limits';
import { fieldKeyFrom, normalizeText, parseLocaleNumber } from '../values';
import type { HtmlContext } from './context';

const SAFE_CLASS = /^[A-Za-z_][\w-]{0,40}$/;
const SAFE_TOKEN = /^[\w:.-]{1,64}$/;

/** Collects suggestions with unique keys, in a stable order, up to the limit. */
export class DiscoveryList {
  readonly fields: DiscoveredField[] = [];
  private readonly keys = new Set<string>();
  private readonly locators = new Set<string>();

  constructor(private readonly max: number) {}

  add(field: Omit<DiscoveredField, 'key'> & { key: string | null }): void {
    if (!field.key || this.fields.length >= this.max || this.locators.has(field.locator)) return;
    if (field.suggested?.source?.kind === 'css' && !cssSelectorSchema.safeParse(field.suggested.source.selector).success) return;
    let key = field.key;
    for (let suffix = 2; this.keys.has(key); suffix++) key = `${field.key.slice(0, 58)}_${suffix}`;
    this.keys.add(key);
    this.locators.add(field.locator);
    const suggested = field.suggested ? { ...field.suggested, key } : undefined;
    this.fields.push({ ...field, key, label: truncate(field.label, 120), sample: truncate(field.sample, 300), reason: truncate(field.reason, 300),
      locator: truncate(field.locator, 512), ...(suggested && { suggested }) });
  }
}

function cssField(key: string, selector: string, type: FieldDefinition['type'] = 'string', extra: Partial<Extract<NonNullable<FieldDefinition['source']>, { kind: 'css' }>> = {}): FieldDefinition {
  return { key, type, required: false, source: { kind: 'css', selector, ...extra } };
}

function guessType(sample: string): FieldDefinition['type'] {
  if (/^[^\d]{0,4}\d[\d.,\s]*[^\d]{0,4}$/.test(sample) && /[$€£¥₹]|\b[A-Z]{3}\b/.test(sample)) return 'currency';
  if (/^-?\d[\d.,]*$/.test(sample) && parseLocaleNumber(sample) !== null) return 'number';
  return 'string';
}

/**
 * Deterministic field discovery from the static page: no AI and no fetching. Each
 * suggestion says where it was found and why; nothing is extracted until a user
 * adds it to a schema.
 */
export function discoverHtmlFields(context: HtmlContext, list: DiscoveryList): void {
  const { $ } = context;
  const h1 = $('h1').first().get(0) as Element | undefined;
  if (h1 && elementText(h1)) {
    list.add({ key: 'heading', label: 'Main heading', source: 'semantic-html', reason: 'The page\'s first <h1>.', sample: elementText(h1),
      locator: 'h1', suggested: cssField('heading', 'h1') });
  }
  const time = $('time[datetime]').first().get(0) as Element | undefined;
  if (time) {
    list.add({ key: 'date', label: 'Date', source: 'semantic-html', reason: 'A <time> element with a machine-readable datetime.',
      sample: time.attribs?.datetime ?? '', locator: 'time[datetime]', suggested: { key: 'date', type: 'string', required: false,
        source: { kind: 'css', selector: 'time[datetime]', extract: 'attribute', attribute: 'datetime' } } });
  }
  for (const name of ['og:title', 'og:description', 'og:image', 'product:price:amount', 'product:price:currency', 'article:published_time']) {
    const content = $('meta').filter((_index, node) => ((node as Element).attribs?.property ?? '') === name).first().attr('content');
    if (content) {
      list.add({ key: fieldKeyFrom(name.replace(/^og:|^product:/, '')), label: name, source: 'metadata', reason: `A <meta property="${name}"> tag.`,
        sample: content, locator: `meta[property="${name}"]`, suggested: { key: 'x', type: 'string', required: false, source: { kind: 'meta', name } } });
    }
  }
  const itemprops = new Map<string, Element>();
  for (const element of $('[itemprop]').toArray() as Element[]) {
    const name = element.attribs?.itemprop ?? '';
    if (SAFE_TOKEN.test(name) && !itemprops.has(name)) itemprops.set(name, element);
  }
  for (const [name, element] of [...itemprops].slice(0, 20)) {
    const sample = element.attribs?.content ?? elementText(element);
    if (!sample) continue;
    list.add({ key: fieldKeyFrom(name), label: name, source: 'semantic-html', reason: `Microdata property itemprop="${name}".`, sample,
      locator: `[itemprop="${name}"]`, suggested: element.attribs?.content !== undefined
        ? cssField('x', `[itemprop="${name}"]`, guessType(sample), { extract: 'attribute', attribute: 'content' })
        : cssField('x', `[itemprop="${name}"]`, guessType(sample)) });
  }
  // Label-value pairs: definition lists and two-column rows of <th>/<td>.
  for (const term of ($('dl > dt').toArray() as Element[]).slice(0, 60)) {
    const definition = $(term).nextAll('dd').first().get(0) as Element | undefined;
    const label = elementText(term).replace(/:$/, '');
    if (!definition || !label || label.length > 60 || isHidden(term)) continue;
    const selector = cssPath($, definition);
    const sample = elementText(definition);
    if (!selector || !sample) continue;
    list.add({ key: fieldKeyFrom(label), label, source: 'definition-list', reason: 'A term and definition in a <dl>.', sample, locator: selector,
      suggested: cssField('x', selector, guessType(sample)) });
  }
  for (const row of ($('tr').toArray() as Element[]).slice(0, 300)) {
    const cells = $(row).children('th, td').toArray() as Element[];
    if (cells.length !== 2 || cells[0]!.name !== 'th' || cells[1]!.name !== 'td') continue;
    const label = elementText(cells[0]!).replace(/:$/, '');
    const selector = cssPath($, cells[1]!);
    const sample = elementText(cells[1]!);
    if (!label || label.length > 60 || !selector || !sample) continue;
    list.add({ key: fieldKeyFrom(label), label, source: 'label-value', reason: 'A labelled row (<th> then <td>).', sample, locator: selector,
      suggested: cssField('x', selector, guessType(sample)) });
  }
  for (const item of ($('li, p').toArray() as Element[]).slice(0, 2000)) {
    const strong = $(item).children('strong, b, span[class*="label"]').first().get(0) as Element | undefined;
    if (!strong) continue;
    const label = elementText(strong);
    const match = /^(.{1,40}?):\s*$/.exec(label);
    const full = elementText(item);
    if (!match || full.length > 200) continue;
    const sample = normalizeText(full.slice(full.indexOf(':') + 1));
    const selector = cssPath($, item);
    if (!sample || !selector) continue;
    list.add({ key: fieldKeyFrom(match[1]!), label: match[1]!, source: 'label-value', reason: 'A "Label: value" line; the selector returns the whole line.',
      sample, locator: selector, suggested: cssField('x', selector) });
  }
  ($('table').toArray() as Element[]).slice(0, 10).forEach((table, index) => {
    const headers = ($(table).find('th').toArray() as Element[]).slice(0, 8).map((cell) => elementText(cell)).filter(Boolean);
    const rows = $(table).find('tr').length;
    if (rows < 2) return;
    const selector = cssPath($, table) ?? 'table';
    list.add({ key: `table_${index + 1}`, label: `Table ${index + 1}`, source: 'table',
      reason: `A table with ${rows} rows; it is returned whole in the tables section.`, sample: headers.join(', ') || `${rows} rows`, locator: selector });
  });
  discoverRepeatedStructures(context, list);
}

/**
 * Lists of similar elements (product cards, search results): at least three
 * siblings with the same tag and classes, each with text and a link or image.
 */
function discoverRepeatedStructures(context: HtmlContext, list: DiscoveryList): void {
  const { $ } = context;
  const found: Array<{ selector: string; count: number; sample: string; weight: number }> = [];
  for (const parent of ($('body *').toArray() as Element[]).slice(0, 20_000)) {
    const children = parent.children.filter((node): node is Element => node.type === 'tag');
    if (children.length < 3) continue;
    const groups = new Map<string, Element[]>();
    for (const child of children) {
      const classes = (child.attribs?.class ?? '').split(/\s+/).filter((name) => SAFE_CLASS.test(name)).sort().slice(0, 2);
      const signature = `${child.name}${classes.map((name) => `.${name}`).join('')}`;
      groups.set(signature, [...(groups.get(signature) ?? []), child]);
    }
    for (const [signature, members] of groups) {
      if (members.length < 3 || (['li', 'tr', 'option', 'td', 'th'].includes(members[0]!.name) && !signature.includes('.'))) continue;
      const rich = members.filter((member) => elementText(member).length >= 10 && $(member).find('a[href], img').length > 0);
      if (rich.length < 3) continue;
      const parentPath = cssPath($, parent);
      if (!parentPath) continue;
      const selector = `${parentPath} > ${signature}`;
      const averageText = rich.reduce((sum, member) => sum + elementText(member).length, 0) / rich.length;
      found.push({ selector, count: members.length, sample: elementText(rich[0]!), weight: rich.length * Math.min(averageText, 300) });
    }
  }
  found.sort((a, b) => b.weight - a.weight || a.selector.localeCompare(b.selector));
  found.slice(0, 5).forEach((item, index) => {
    list.add({ key: `repeated_item_${index + 1}`, label: `Repeated item (${item.count})`, source: 'repeated-structure',
      reason: `${item.count} similar elements; use the selector as a record selector to extract one record per item.`,
      sample: item.sample, locator: item.selector, suggested: cssField('x', item.selector, 'text') });
  });
}
