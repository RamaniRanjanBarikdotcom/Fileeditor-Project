import type { ExtractionRecord, ExtractionResult, JsonValue } from '@docconv/scraper-core';
import * as XLSX from 'sheetjs-style';

/** Excel's limit for one cell. */
const MAX_CELL = 32_000;

/** A leading =, +, - or @ would make a spreadsheet evaluate the cell; prefix it so it stays text. */
export function spreadsheetText(value: string): string {
  const bounded = value.length > MAX_CELL ? `${value.slice(0, MAX_CELL - 1)}…` : value;
  return /^[\s]*[=+\-@\t\r]/.test(bounded) ? `'${bounded}` : bounded;
}

/** One cell for any field value: lists joined, objects as JSON, conflicts listed as candidates. */
export function cellValue(field: ExtractionRecord['fields'][string] | undefined): string | number | boolean {
  if (!field || field.status === 'missing' || field.value === null) return '';
  const { value } = field;
  if (field.status === 'conflict' && Array.isArray(value)) return spreadsheetText(`[conflict] ${value.map(display).join(' | ')}`);
  if (typeof value === 'number' || typeof value === 'boolean') return field.status === 'invalid' ? spreadsheetText(`[invalid] ${value}`) : value;
  const text = display(value);
  return spreadsheetText(field.status === 'invalid' ? `[invalid] ${text}` : text);
}

function display(value: JsonValue): string {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object')) return value.map((item) => String(item ?? '')).join(' | ');
  return JSON.stringify(value);
}

/** Column order: identity columns, then field keys in first-seen order. */
function columns(records: ExtractionRecord[]): string[] {
  const keys: string[] = [];
  for (const record of records) for (const key of Object.keys(record.fields)) if (!keys.includes(key)) keys.push(key);
  return keys;
}

function rowsFor(records: ExtractionRecord[], withGroup: boolean) {
  const keys = columns(records);
  return records.map((record) => {
    const row: Record<string, string | number | boolean> = withGroup ? { group: record.group ?? '' } : {};
    row.record_id = record.id;
    row.entity_type = spreadsheetText(record.entityType ?? '');
    row.parent_id = record.parentId ?? '';
    for (const key of keys) row[key] = cellValue(record.fields[key]);
    return row;
  });
}

const GROUP_ORDER = ['custom', 'product', 'product-group', 'offer', 'aggregate-offer', 'rating', 'review', 'article', 'metadata', 'open-graph',
  'twitter-card', 'organization', 'local-business', 'person', 'breadcrumb', 'item-list', 'faq', 'event', 'web-page', 'table', 'heading',
  'link', 'image', 'form', 'embedded-json'];

function orderedGroups(records: ExtractionRecord[]): string[] {
  const groups = [...new Set(records.map((record) => record.group ?? 'other'))];
  return groups.sort((a, b) => (GROUP_ORDER.indexOf(a) + 1 || 999) - (GROUP_ORDER.indexOf(b) + 1 || 999) || a.localeCompare(b));
}

/**
 * Exports of one extraction: JSON is the full result (records, evidence,
 * warnings, diagnostics); CSV is every record with its group; XLSX has one
 * sheet per group and an Evidence sheet. Page content is never included.
 */
export function extractionExports(result: ExtractionResult) {
  const json = JSON.stringify(result);
  const csvRows = rowsFor(result.records, true);
  // Every row has the same columns (the union of all field keys).
  const header = csvRows.length ? Object.keys(csvRows[0]!) : ['group', 'record_id', 'entity_type', 'parent_id'];
  const csvLine = (values: Array<string | number | boolean>) => values.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',');
  const csv = [csvLine(header), ...csvRows.map((row) => csvLine(header.map((key) => row[key] ?? '')))].join('\r\n');

  const workbook = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const group of orderedGroups(result.records)) {
    const records = result.records.filter((record) => (record.group ?? 'other') === group);
    let name = group.replace(/[\\/?*[\]:]/g, '-').slice(0, 28) || 'records';
    for (let suffix = 2; used.has(name); suffix++) name = `${name.slice(0, 25)}-${suffix}`;
    used.add(name);
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rowsFor(records, false)), name);
  }
  if (!used.size) XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([{ note: 'No records were extracted.' }]), 'records');
  const evidence = result.evidence.map((item) => ({
    record_id: item.recordId, field: item.field, status: item.status, method: item.method, locator: spreadsheetText(item.locator ?? ''),
    engine: `${item.engineId}@${item.engineVersion}`, artifact: item.artifactRef ?? '', content_hash: item.contentHash ?? '',
    raw_value: spreadsheetText(item.rawValue ?? ''), note: spreadsheetText(item.note ?? ''),
  }));
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(evidence.length ? evidence : [{ note: 'No evidence.' }]), 'Evidence');
  return [
    { format: 'json', type: 'application/json', body: json },
    { format: 'csv', type: 'text/csv; charset=utf-8', body: `\uFEFF${csv}` },
    { format: 'xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer },
  ] as const;
}
