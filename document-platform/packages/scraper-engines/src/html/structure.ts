import { cssPath, elementText, isHidden, type Element } from '../dom';
import { truncate } from '../limits';
import { normalizeText, parseLocaleNumber, resolveHttpUrl } from '../values';
import { warn, type HtmlContext } from './context';
import { imageSource } from './media';

/** The landmark a link sits in, for telling navigation from content. */
function region(element: Element): string {
  let current = element.parent as Element | null;
  while (current && current.type === 'tag') {
    const role = current.attribs?.role;
    if (current.name === 'nav' || role === 'navigation') return 'navigation';
    if (current.name === 'header' || role === 'banner') return 'header';
    if (current.name === 'footer' || role === 'contentinfo') return 'footer';
    if (current.name === 'aside' || role === 'complementary') return 'aside';
    if (current.name === 'main' || role === 'main' || current.name === 'article') return 'main';
    current = current.parent as Element | null;
  }
  return 'body';
}

/** Links as found: absolute http(s) only, first occurrence of each address. Nothing is followed. */
export function extractLinks(context: HtmlContext): void {
  const { $, baseUrl, limits, builder, pageHost } = context;
  const seen = new Set<string>();
  let skipped = 0;
  const anchors = $('a[href], area[href]').toArray() as Element[];
  for (const anchor of anchors) {
    const href = anchor.attribs?.href ?? '';
    const url = resolveHttpUrl(href, baseUrl);
    if (!url) { skipped++; continue; }
    const key = url.split('#')[0]!;
    if (seen.has(key)) continue;
    if (seen.size >= limits.maxLinks) {
      warn(context, 'LINK_LIMIT_REACHED', `Only the first ${limits.maxLinks} distinct links were recorded.`);
      break;
    }
    seen.add(key);
    const locator = cssPath($, anchor) ?? 'a[href]';
    const text = truncate(elementText(anchor) || anchor.attribs?.['aria-label'] || anchor.attribs?.title
      || ($(anchor).find('img[alt]').first().attr('alt') ?? ''), 500);
    const rel = normalizeText(anchor.attribs?.rel ?? '').toLowerCase();
    const record = builder.record(`html:link:${seen.size}`, { group: 'link' });
    const source = { method: 'html-css' as const, locator, raw: href };
    record.set('url', url, source)
      .set('text', text, { method: 'html-css', locator })
      .set('rel', rel, { method: 'html-css', locator })
      .set('internal', new URL(url).hostname === pageHost, { method: 'html-css', locator, note: 'Same host as the page.' })
      .set('nofollow', /\bnofollow\b|\bugc\b|\bsponsored\b/.test(rel), { method: 'html-css', locator })
      .set('region', region(anchor), { method: 'dom', locator });
  }
  if (skipped) warn(context, 'LINKS_SKIPPED', `${skipped} link(s) were not http(s) addresses (for example mailto: or javascript:) and were left out.`);
}

/** Images with their best address (lazy-loading aware) and srcset. Nothing is downloaded. */
export function extractImages(context: HtmlContext): void {
  const { $, baseUrl, limits, builder } = context;
  const seen = new Set<string>();
  for (const image of $('img, picture > source:only-child').toArray() as Element[]) {
    const source = imageSource($, image, baseUrl);
    if (!source || seen.has(source.url)) continue;
    if (seen.size >= limits.maxImages) {
      warn(context, 'IMAGE_LIMIT_REACHED', `Only the first ${limits.maxImages} distinct images were recorded.`);
      break;
    }
    seen.add(source.url);
    const locator = cssPath($, image) ?? 'img';
    const width = parseLocaleNumber(image.attribs?.width ?? '');
    const height = parseLocaleNumber(image.attribs?.height ?? '');
    const record = builder.record(`html:image:${seen.size}`, { group: 'image' });
    record.set('url', source.url, { method: 'html-css', locator, raw: image.attribs?.[source.attribute] ?? source.url, note: `From ${source.attribute}.` })
      .set('alt', truncate(normalizeText(image.attribs?.alt ?? ''), 500), { method: 'html-css', locator })
      .set('width', width, { method: 'html-css', locator })
      .set('height', height, { method: 'html-css', locator })
      .set('srcset', source.srcset.length > 1 ? source.srcset : [], { method: 'html-css', locator })
      .set('lazy', source.lazy, { method: 'html-css', locator });
    if (isHidden(image)) record.set('hidden', true, { method: 'html-css', locator, note: 'Hidden by markup.' });
  }
}

export function extractHeadings(context: HtmlContext): void {
  const { $, limits, builder } = context;
  let count = 0;
  for (const heading of $('h1, h2, h3, h4, h5, h6').toArray() as Element[]) {
    const text = truncate(elementText(heading), 1000);
    if (!text) continue;
    if (++count > limits.maxHeadings) {
      warn(context, 'HEADING_LIMIT_REACHED', `Only the first ${limits.maxHeadings} headings were recorded.`);
      break;
    }
    const locator = cssPath($, heading) ?? heading.name;
    builder.record(`html:heading:${count}`, { group: 'heading' })
      .set('level', Number(heading.name.slice(1)), { method: 'html-css', locator })
      .set('text', text, { method: 'html-css', locator })
      .set('anchor', heading.attribs?.id ?? '', { method: 'html-css', locator });
  }
}

/**
 * Form structure only: where it would submit, its method and its fields' names,
 * types and labels. Field values (including hidden tokens) are never read, and
 * nothing is submitted.
 */
export function extractForms(context: HtmlContext): void {
  const { $, baseUrl, limits, builder } = context;
  ($('form').toArray() as Element[]).slice(0, limits.maxForms).forEach((form, index) => {
    const locator = cssPath($, form) ?? 'form';
    const controls = $(form).find('input, select, textarea, button').toArray() as Element[];
    const fields = controls.slice(0, limits.maxFormFields).map((control) => {
      const id = control.attribs?.id;
      const labelFor = id ? $('label').filter((_index, node) => (node as Element).attribs?.for === id).get(0) as Element | undefined : undefined;
      const wrapping = $(control).closest('label').get(0) as Element | undefined;
      const wrappingText = wrapping ? elementText($(wrapping).clone().find('select, textarea, option, button').remove().end().get(0) as Element) : '';
      const label = (labelFor && elementText(labelFor)) || wrappingText || control.attribs?.['aria-label'] || control.attribs?.placeholder || '';
      return {
        name: truncate(control.attribs?.name ?? '', 100),
        type: control.name === 'input' ? (control.attribs?.type ?? 'text').toLowerCase().slice(0, 30) : control.name,
        required: 'required' in (control.attribs ?? {}),
        label: truncate(normalizeText(label), 200),
      };
    });
    const types = new Set(fields.map((field) => field.type));
    const action = form.attribs?.action === undefined ? context.artifact.finalUrl : resolveHttpUrl(form.attribs.action, baseUrl);
    builder.record(`html:form:${index + 1}`, { group: 'form' })
      .set('action', action ?? '', { method: 'html-css', locator, raw: form.attribs?.action ?? '', note: 'Not submitted.' })
      .set('method', (form.attribs?.method ?? 'get').toLowerCase().slice(0, 10), { method: 'html-css', locator })
      .set('name', form.attribs?.name ?? form.attribs?.id ?? '', { method: 'html-css', locator })
      .set('field_count', controls.length, { method: 'html-css', locator })
      .set('fields', fields, { method: 'html-css', locator, note: 'Names, types and labels only; values are never read.' })
      .set('has_password', types.has('password'), { method: 'html-css', locator })
      .set('has_file_upload', types.has('file'), { method: 'html-css', locator });
  });
}

interface Cell { text: string; header: boolean }

/** Expands rowspan and colspan into a rectangular grid (bounded). */
function tableGrid(context: HtmlContext, table: Element): { grid: Array<Array<Cell | null>>; headerRows: number; truncated: boolean } {
  const { $, limits } = context;
  const rows = $(table).children('thead, tbody, tfoot').children('tr').add($(table).children('tr')).toArray() as Element[];
  // thead rows first, then body rows in order, then tfoot, as the HTML table model orders them.
  const ordered = [
    ...rows.filter((row) => (row.parent as Element).name === 'thead'),
    ...rows.filter((row) => (row.parent as Element).name !== 'thead' && (row.parent as Element).name !== 'tfoot'),
    ...rows.filter((row) => (row.parent as Element).name === 'tfoot'),
  ];
  const headRows = ordered.filter((row) => (row.parent as Element).name === 'thead').length;
  const grid: Array<Array<Cell | null>> = [];
  const truncated = ordered.length > limits.maxTableRows;
  ordered.slice(0, limits.maxTableRows).forEach((row, rowIndex) => {
    grid[rowIndex] ??= [];
    let column = 0;
    for (const cell of $(row).children('td, th').toArray() as Element[]) {
      while (grid[rowIndex]![column] !== undefined) column++;
      const colspan = Math.min(Math.max(1, Math.floor(parseLocaleNumber(cell.attribs?.colspan ?? '1') ?? 1)), limits.maxSpan);
      const rowspan = Math.min(Math.max(1, Math.floor(parseLocaleNumber(cell.attribs?.rowspan ?? '1') ?? 1)), limits.maxSpan);
      const value: Cell = { text: truncate(elementText(cell), 2000), header: cell.name === 'th' };
      for (let r = 0; r < rowspan && rowIndex + r < Math.min(ordered.length, limits.maxTableRows); r++) {
        grid[rowIndex + r] ??= [];
        for (let c = 0; c < colspan && column + c < limits.maxTableColumns; c++) grid[rowIndex + r]![column + c] = value;
      }
      column += colspan;
      if (column >= limits.maxTableColumns) break;
    }
  });
  const width = Math.max(0, ...grid.map((row) => row.length));
  for (const row of grid) for (let column = 0; column < width; column++) row[column] ??= null;
  let headerRows = headRows;
  if (!headerRows) {
    while (headerRows < grid.length - 1 && grid[headerRows]!.length && grid[headerRows]!.every((cell) => cell?.header)) headerRows++;
  }
  return { grid, headerRows, truncated };
}

/**
 * Data tables with spans expanded. Headers come from <thead> or leading rows of
 * <th>; otherwise they are generated (column_1, …) and marked as generated.
 */
export function extractTables(context: HtmlContext): void {
  const { $, limits, builder } = context;
  let count = 0;
  for (const table of $('table').toArray() as Element[]) {
    const role = (table.attribs?.role ?? '').toLowerCase();
    if (role === 'presentation' || role === 'none') continue;
    const { grid, headerRows, truncated } = tableGrid(context, table);
    const width = grid[0]?.length ?? 0;
    if (grid.length < 1 || width < 1 || grid.length * width < 2) continue;
    if (++count > limits.maxTables) {
      warn(context, 'TABLE_LIMIT_REACHED', `Only the first ${limits.maxTables} tables were recorded.`);
      break;
    }
    const observed = headerRows > 0;
    const headers = Array.from({ length: width }, (_unused, column) => {
      if (!observed) return `column_${column + 1}`;
      const labels: string[] = [];
      for (let row = 0; row < headerRows; row++) {
        const text = grid[row]![column]?.text ?? '';
        if (text && labels[labels.length - 1] !== text) labels.push(text);
      }
      return labels.join(' / ') || `column_${column + 1}`;
    });
    const body = grid.slice(headerRows).map((row) => row.map((cell) => cell?.text ?? ''));
    const locator = cssPath($, table) ?? 'table';
    const captionElement = $(table).children('caption').get(0) as Element | undefined;
    const caption = captionElement ? truncate(elementText(captionElement), 500) : '';
    const record = builder.record(`html:table:${count}`, { group: 'table' });
    record.set('caption', caption, { method: 'html-css', locator })
      .set('headers', headers, { method: 'html-css', locator, note: observed ? 'Headers found in the table.' : 'The table has no header row; names were generated.' })
      .set('header_source', observed ? 'observed' : 'generated', { method: 'html-css', locator })
      .set('rows', body, { method: 'html-css', locator })
      .set('row_count', body.length, { method: 'html-css', locator })
      .set('column_count', width, { method: 'html-css', locator });
    if (truncated) {
      record.set('truncated', true, { method: 'html-css', locator, note: `Only the first ${limits.maxTableRows} rows were read.` });
      warn(context, 'TABLE_TRUNCATED', `A table had more than ${limits.maxTableRows} rows; the rest were left out.`);
    }
  }
}
