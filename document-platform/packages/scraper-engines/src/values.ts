/** Collapses whitespace the way rendered text reads (including non-breaking spaces). */
export function normalizeText(value: string): string {
  return value.replace(/[\s\u00A0\u2000-\u200B\u202F\u205F\u3000]+/g, ' ').trim();
}

/**
 * Resolves a URL against the page, accepting only http(s). javascript:, data:,
 * vbscript:, file: and similar never come out of extraction.
 */
export function resolveHttpUrl(value: string | undefined | null, base: string): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  try {
    const url = new URL(trimmed, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export interface SrcsetCandidate {
  url: string;
  descriptor: string | null;
  /** Width in pixels (w) or density multiplied by 1000 (x), for ordering only. */
  weight: number;
}

/** Parses srcset; candidates in source order, unresolvable ones dropped. */
export function parseSrcset(srcset: string | undefined, base: string, max = 30): SrcsetCandidate[] {
  if (!srcset) return [];
  const candidates: SrcsetCandidate[] = [];
  for (const part of srcset.split(/,(?=\s*\S)(?![^()]*\))/).slice(0, max)) {
    const [rawUrl, descriptor] = part.trim().split(/\s+/, 2);
    const url = resolveHttpUrl(rawUrl, base);
    if (!url) continue;
    let weight = 1000;
    const match = /^(\d+(?:\.\d+)?)([wx])$/i.exec(descriptor ?? '');
    if (match) weight = match[2]!.toLowerCase() === 'w' ? Number(match[1]) : Number(match[1]) * 1000;
    candidates.push({ url, descriptor: descriptor ?? null, weight });
  }
  return candidates;
}

/**
 * Parses a number written with either decimal convention ("1,234.56", "1.234,56",
 * "1 234,56", "12,5"). Returns null when the text holds no unambiguous number.
 */
export function parseLocaleNumber(text: string): number | null {
  // Text that reads as an expression ("=1+1", "2*3") is not a number, whatever digits it holds.
  if (/[=*/^]|\d\s*[+-]\s*\d/.test(text)) return null;
  const match = /[-+]?\d[\d.,'\s\u00A0\u202F]*/.exec(text);
  if (!match) return null;
  let raw = match[0].replace(/[\s\u00A0\u202F']/g, '').replace(/[.,]+$/, '');
  const negative = raw.startsWith('-');
  raw = raw.replace(/^[-+]/, '');
  const lastComma = raw.lastIndexOf(',');
  const lastDot = raw.lastIndexOf('.');
  let normalized: string;
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? ',' : '.';
    const thousands = decimal === ',' ? '.' : ',';
    normalized = raw.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    const groups = raw.split(',');
    // "1,234" and "1,234,567" are thousands; "12,5" and "1,25" are decimals.
    normalized = groups.length > 2 || (groups.length === 2 && groups[1]!.length === 3) ? groups.join('') : raw.replace(',', '.');
  } else if (lastDot >= 0) {
    const groups = raw.split('.');
    normalized = groups.length > 2 ? groups.join('') : raw;
  } else {
    normalized = raw;
  }
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/** ISO 4217 codes recognised in text; symbols only where they name one currency. */
const UNAMBIGUOUS_SYMBOLS: Record<string, string> = { '€': 'EUR', '£': 'GBP', '₹': 'INR', '₩': 'KRW', '₺': 'TRY', '₽': 'RUB', '₪': 'ILS', '₫': 'VND', '₦': 'NGN', '₱': 'PHP' };
const ISO_CODE = /\b(USD|EUR|GBP|INR|JPY|CNY|CAD|AUD|NZD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|BRL|MXN|ZAR|SGD|HKD|KRW|TRY|RUB|ILS|AED|SAR|THB|IDR|MYR|PHP|VND|NGN|ARS|CLP|COP|PEN|TWD)\b/;

export interface ParsedPrice {
  amount: number;
  /** ISO 4217, or null when the text names no single currency ("$" is shared). */
  currency: string | null;
  symbol: string | null;
}

export function parsePrice(text: string): ParsedPrice | null {
  const amount = parseLocaleNumber(text);
  if (amount === null) return null;
  const iso = ISO_CODE.exec(text.toUpperCase());
  const symbol = /[$€£¥₹₩₺₽₪₫₦₱]/.exec(text)?.[0] ?? null;
  const currency = iso?.[1] ?? (symbol ? UNAMBIGUOUS_SYMBOLS[symbol] ?? null : null);
  return { amount, currency, symbol };
}

const TRUE_WORDS = new Set(['true', 'yes', 'y', '1', 'on', 'checked', 'selected', 'available', 'in stock', 'instock']);
const FALSE_WORDS = new Set(['false', 'no', 'n', '0', 'off', 'unavailable', 'out of stock', 'outofstock', 'sold out', 'soldout']);

export function parseBooleanText(text: string): boolean | null {
  const value = normalizeText(text).toLowerCase();
  if (TRUE_WORDS.has(value)) return true;
  if (FALSE_WORDS.has(value)) return false;
  return null;
}

/** ISO 8601 dates and date-times only; free-text dates are left to later phases. */
export function parseIsoDate(text: string): string | null {
  const value = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(value)) return null;
  const time = Date.parse(value.replace(' ', 'T'));
  return Number.isNaN(time) ? null : value;
}

/** A schema.org enumeration URL ("https://schema.org/InStock") as its term ("InStock"). */
export function schemaTerm(value: string): string {
  const match = /^(?:https?:\/\/)?schema\.org\/(\w+)$/i.exec(value.trim());
  return match ? match[1]! : value.trim();
}

/** A field key from a free-text label, or null when nothing usable remains. */
export function fieldKeyFrom(label: string): string | null {
  const key = normalizeText(label).replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036F]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1').slice(0, 48);
  return key && /^[a-z][a-z0-9_]{0,63}$/.test(key) ? key : null;
}
