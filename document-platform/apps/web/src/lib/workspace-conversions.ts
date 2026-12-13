// Formats and conversion paths offered by the workspace converter (/app).
//
// This mirrors CONVERSION_MATRIX in packages/conversion-router. The web app
// does not bundle that package, so test/workspace-conversions.test.mjs fails
// whenever the two lists drift apart.

export type SourceFormat =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'csv'
  | 'json'
  | 'html'
  | 'markdown'
  | 'txt'
  | 'png'
  | 'jpg'
  | 'url';

export type TargetFormat = 'pdf' | 'docx' | 'html' | 'markdown' | 'txt' | 'xlsx' | 'csv' | 'zip';

/** A: layout-faithful engine. B: good structure, some styling lost. C: text and headings only. */
export type ConversionQuality = 'A' | 'B' | 'C';

export interface ConversionOption {
  target: TargetFormat;
  quality: ConversionQuality;
  /** One short sentence telling the user what they will get. */
  note: string;
}

export const FORMAT_LABELS: Record<SourceFormat | TargetFormat, { name: string; ext: string }> = {
  pdf: { name: 'PDF', ext: '.pdf' },
  docx: { name: 'Word', ext: '.docx' },
  xlsx: { name: 'Excel', ext: '.xlsx' },
  pptx: { name: 'PowerPoint', ext: '.pptx' },
  csv: { name: 'CSV', ext: '.csv' },
  json: { name: 'JSON', ext: '.json' },
  html: { name: 'HTML', ext: '.html' },
  markdown: { name: 'Markdown', ext: '.md' },
  txt: { name: 'Plain text', ext: '.txt' },
  png: { name: 'PNG image', ext: '.png' },
  jpg: { name: 'JPG image', ext: '.jpg' },
  url: { name: 'Web page', ext: 'URL' },
  zip: { name: 'Page images', ext: '.zip' },
};

export const QUALITY_LABELS: Record<ConversionQuality, string> = {
  A: 'Best fidelity',
  B: 'Good',
  C: 'Text only',
};

export const WORKSPACE_CONVERSIONS: Record<SourceFormat, ConversionOption[]> = {
  pdf: [
    { target: 'docx', quality: 'A', note: 'Editable Word file with the layout rebuilt. Scanned pages are read with OCR.' },
    { target: 'txt', quality: 'B', note: 'All text in reading order.' },
    { target: 'html', quality: 'B', note: 'Headings, paragraphs and lists as a web page.' },
    { target: 'markdown', quality: 'C', note: 'Text and headings for notes or docs sites.' },
    { target: 'zip', quality: 'A', note: 'Every page as a PNG image, in one archive.' },
  ],
  docx: [
    { target: 'pdf', quality: 'A', note: 'Print-ready PDF rendered by LibreOffice.' },
    { target: 'html', quality: 'B', note: 'Clean web page from your document.' },
    { target: 'markdown', quality: 'B', note: 'Text and headings for notes or docs sites.' },
  ],
  xlsx: [
    { target: 'pdf', quality: 'A', note: 'Each sheet laid out as printable pages.' },
    { target: 'csv', quality: 'A', note: 'Values from the first sheet.' },
  ],
  pptx: [{ target: 'pdf', quality: 'A', note: 'One page per slide.' }],
  csv: [{ target: 'xlsx', quality: 'A', note: 'A spreadsheet you can open in Excel.' }],
  json: [{ target: 'xlsx', quality: 'A', note: 'Records as spreadsheet rows.' }],
  html: [
    { target: 'pdf', quality: 'A', note: 'Rendered in Chromium, exactly as a browser shows it.' },
    { target: 'docx', quality: 'B', note: 'Editable Word file from the page content.' },
    { target: 'markdown', quality: 'B', note: 'Text and headings without styling.' },
  ],
  markdown: [
    { target: 'pdf', quality: 'A', note: 'Styled, print-ready document.' },
    { target: 'docx', quality: 'A', note: 'Editable Word file with headings preserved.' },
    { target: 'html', quality: 'A', note: 'A standalone web page.' },
  ],
  txt: [
    { target: 'pdf', quality: 'A', note: 'Plain text set on clean pages.' },
    { target: 'docx', quality: 'A', note: 'Editable Word file.' },
  ],
  png: [{ target: 'pdf', quality: 'A', note: 'The image placed on a PDF page.' }],
  jpg: [{ target: 'pdf', quality: 'A', note: 'The image placed on a PDF page.' }],
  url: [
    { target: 'pdf', quality: 'A', note: 'The page captured in Chromium, as it looks in a browser.' },
    { target: 'docx', quality: 'B', note: 'Editable Word file from the page content.' },
    { target: 'txt', quality: 'B', note: 'The readable text of the page.' },
    { target: 'html', quality: 'C', note: 'Simplified HTML of the main content.' },
    { target: 'markdown', quality: 'C', note: 'Text and headings for notes.' },
  ],
};

const EXTENSION_TO_SOURCE: Record<string, SourceFormat> = {
  pdf: 'pdf',
  docx: 'docx',
  xlsx: 'xlsx',
  pptx: 'pptx',
  csv: 'csv',
  json: 'json',
  html: 'html',
  htm: 'html',
  md: 'markdown',
  markdown: 'markdown',
  txt: 'txt',
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
};

/** Value for the file input's `accept` attribute. */
export const ACCEPTED_FILE_EXTENSIONS = Object.keys(EXTENSION_TO_SOURCE)
  .map((ext) => `.${ext}`)
  .join(',');

/** Short list shown in the drop zone. */
export const ACCEPTED_FILE_SUMMARY = 'PDF, Word, Excel, PowerPoint, CSV, JSON, HTML, Markdown, TXT, PNG, JPG';

export function detectSourceFormat(filename: string): SourceFormat | null {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return null;
  return EXTENSION_TO_SOURCE[filename.slice(dot + 1).toLowerCase()] ?? null;
}

export function conversionsFor(source: SourceFormat | null): ConversionOption[] {
  return source ? WORKSPACE_CONVERSIONS[source] : [];
}

/** Returns a normalized http(s) URL, or null when the text is not one. */
export function parseWebUrl(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
