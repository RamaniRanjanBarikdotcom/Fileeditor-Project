import type { ContentKind } from '@docconv/scraper-core';

/** Bytes inspected when sniffing content or a <meta> charset (WHATWG uses 1024). */
export const SNIFF_BYTES = 1024;

export interface ParsedContentType {
  mediaType: string;
  charset: string | null;
}

/** Parses a Content-Type header; an invalid header yields an empty media type. */
export function parseContentType(header: string | null | undefined): ParsedContentType {
  if (!header) return { mediaType: '', charset: null };
  const [type = '', ...parameters] = header.split(';');
  const mediaType = type.trim().toLowerCase();
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(mediaType)) return { mediaType: '', charset: null };
  let charset: string | null = null;
  for (const parameter of parameters) {
    const match = /^\s*charset\s*=\s*"?([^";\s]+)"?\s*$/i.exec(parameter);
    if (match) charset = match[1]!.toLowerCase();
  }
  return { mediaType, charset };
}

export function contentKindOf(mediaType: string): ContentKind {
  if (!mediaType) return 'unknown';
  if (mediaType === 'text/html' || mediaType === 'application/xhtml+xml') return 'html';
  if (mediaType === 'application/json' || mediaType === 'application/ld+json' || mediaType.endsWith('+json')) return 'json';
  if (mediaType === 'application/rss+xml' || mediaType === 'application/atom+xml' || mediaType === 'application/feed+json') return 'feed';
  if (mediaType === 'application/xml' || mediaType === 'text/xml' || mediaType.endsWith('+xml')) return 'xml';
  if (mediaType === 'application/pdf' || mediaType.startsWith('application/vnd.openxmlformats') || mediaType === 'application/msword'
    || mediaType.startsWith('application/vnd.ms-') || mediaType.startsWith('application/vnd.oasis.opendocument')) return 'document';
  if (mediaType.startsWith('image/')) return 'image';
  if (mediaType.startsWith('text/')) return 'text';
  return 'binary';
}

const HTML_SIGNATURES = ['<!doctype html', '<html', '<head', '<script', '<iframe', '<h1', '<div', '<font', '<table', '<a', '<style',
  '<title', '<b', '<body', '<br', '<p', '<!--'];

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** Binary signatures that must never be treated as text, whatever the server declares. */
function binarySignature(bytes: Uint8Array): { mediaType: string; kind: ContentKind } | null {
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { mediaType: 'application/pdf', kind: 'document' };
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47])) return { mediaType: 'image/png', kind: 'image' };
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) return { mediaType: 'image/jpeg', kind: 'image' };
  if (startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38])) return { mediaType: 'image/gif', kind: 'image' };
  if (startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { mediaType: 'image/webp', kind: 'image' };
  if (startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) return { mediaType: 'application/zip', kind: 'binary' };
  if (startsWithBytes(bytes, [0x1f, 0x8b])) return { mediaType: 'application/gzip', kind: 'binary' };
  return null;
}

/** Latin-1 view of the first bytes, enough to compare ASCII signatures. */
function asciiPrefix(bytes: Uint8Array, length = SNIFF_BYTES): string {
  let text = '';
  const end = Math.min(bytes.length, length);
  for (let index = 0; index < end; index++) text += String.fromCharCode(bytes[index]!);
  return text;
}

export interface SniffResult {
  mediaType: string;
  kind: ContentKind;
  /** True when the bytes, not the declared type, decided. */
  sniffed: boolean;
}

/**
 * Bounded sniffing (first {@link SNIFF_BYTES}). The declared type is trusted unless it
 * is missing, generic (octet-stream, text/plain) or contradicted by a binary signature.
 */
export function sniffContent(bytes: Uint8Array, declaredMediaType: string): SniffResult {
  const binary = binarySignature(bytes);
  const declaredKind = contentKindOf(declaredMediaType);
  if (binary && (declaredKind === 'html' || declaredKind === 'text' || declaredKind === 'json' || declaredKind === 'xml' || !declaredMediaType
    || declaredMediaType === 'application/octet-stream')) {
    return { ...binary, sniffed: true };
  }
  const generic = !declaredMediaType || declaredMediaType === 'application/octet-stream' || declaredMediaType === 'text/plain'
    || declaredMediaType === 'unknown/unknown' || declaredMediaType === 'application/unknown';
  if (!generic) return { mediaType: declaredMediaType, kind: declaredKind, sniffed: false };
  const prefix = asciiPrefix(bytes).replace(/^\uFEFF|^\xEF\xBB\xBF|^\xFE\xFF|^\xFF\xFE/, '').replace(/^[\t\n\f\r ]+/, '').toLowerCase();
  for (const signature of HTML_SIGNATURES) {
    if (prefix.startsWith(signature)) {
      const next = prefix.charAt(signature.length);
      if (next === ' ' || next === '>' || (signature === '<!--' && next !== '')) return { mediaType: 'text/html', kind: 'html', sniffed: true };
    }
  }
  if (prefix.startsWith('<?xml')) {
    if (/<rss[\s>]|<feed[\s>]/.test(prefix)) return { mediaType: 'application/rss+xml', kind: 'feed', sniffed: true };
    if (/<html[\s>]/.test(prefix)) return { mediaType: 'application/xhtml+xml', kind: 'html', sniffed: true };
    return { mediaType: 'application/xml', kind: 'xml', sniffed: true };
  }
  if (!declaredMediaType || declaredMediaType === 'application/octet-stream') {
    if (/^[{[]/.test(prefix)) return { mediaType: 'application/json', kind: 'json', sniffed: true };
    const control = [...prefix].some((char) => { const code = char.charCodeAt(0); return code < 9 || (code > 13 && code < 32 && code !== 27); });
    return control ? { mediaType: 'application/octet-stream', kind: 'binary', sniffed: true } : { mediaType: 'text/plain', kind: 'text', sniffed: true };
  }
  return { mediaType: declaredMediaType, kind: declaredKind, sniffed: false };
}

/** The WHATWG encoding name for a label, or null when the label is unknown. */
export function normalizeCharset(label: string | null | undefined): string | null {
  if (!label) return null;
  try {
    return new TextDecoder(label.trim().toLowerCase()).encoding;
  } catch {
    return null;
  }
}

export type CharsetSource = 'bom' | 'header' | 'meta' | 'xml-declaration' | 'default';

function bomCharset(bytes: Uint8Array): string | null {
  if (startsWithBytes(bytes, [0xef, 0xbb, 0xbf])) return 'utf-8';
  if (startsWithBytes(bytes, [0xfe, 0xff])) return 'utf-16be';
  if (startsWithBytes(bytes, [0xff, 0xfe])) return 'utf-16le';
  return null;
}

/** <meta charset> or <meta http-equiv="Content-Type" content="…charset=…"> in the first bytes. */
function metaCharset(prefix: string): string | null {
  const direct = /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(prefix);
  if (direct) return direct[1]!;
  return null;
}

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * Character encoding by precedence: byte-order mark, Content-Type header, an early
 * <meta> declaration (HTML) or XML declaration, then UTF-8 when the bytes are valid
 * UTF-8 and windows-1252 otherwise. A UTF-16 label in markup means UTF-8 (WHATWG).
 */
export function detectCharset(bytes: Uint8Array, headerCharset: string | null, kind: ContentKind): { charset: string; source: CharsetSource } {
  const bom = bomCharset(bytes);
  if (bom) return { charset: bom, source: 'bom' };
  const header = normalizeCharset(headerCharset);
  if (header) return { charset: header, source: 'header' };
  const prefix = asciiPrefix(bytes);
  if (kind === 'html') {
    const meta = normalizeCharset(metaCharset(prefix));
    if (meta) return { charset: meta.startsWith('utf-16') ? 'utf-8' : meta, source: 'meta' };
  }
  const xml = /^<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(prefix);
  if (xml && (kind === 'xml' || kind === 'feed' || kind === 'html')) {
    const declared = normalizeCharset(xml[1]);
    if (declared) return { charset: declared.startsWith('utf-16') ? 'utf-8' : declared, source: 'xml-declaration' };
  }
  if (kind === 'json') return { charset: 'utf-8', source: 'default' };
  return { charset: isValidUtf8(bytes) ? 'utf-8' : 'windows-1252', source: 'default' };
}

/** Decodes with the given encoding; invalid sequences become U+FFFD instead of failing. */
export function decodeText(bytes: Uint8Array, charset: string): string {
  return new TextDecoder(charset, { fatal: false }).decode(bytes);
}

/** SHA-256 is computed by the caller (Node or Web Crypto); this formats it. */
export function formatHash(hex: string): string {
  return `sha256:${hex.toLowerCase()}`;
}
