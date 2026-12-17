import type { JsonValue } from '@docconv/scraper-core';
import type { RecordHandle, ValueSource } from '../builder';
import type { Element } from '../dom';
import { truncate } from '../limits';
import { normalizeText, parseIsoDate, resolveHttpUrl } from '../values';
import type { HtmlContext } from './context';

interface Candidate {
  value: string;
  source: ValueSource;
}

/** <meta> content by name or property, case-insensitive, first occurrence. */
export function metaContent(context: HtmlContext, key: string): Candidate | null {
  const wanted = key.toLowerCase();
  for (const element of context.$('meta[content]').toArray() as Element[]) {
    const attributes = element.attribs ?? {};
    for (const attribute of ['property', 'name', 'itemprop']) {
      if ((attributes[attribute] ?? '').toLowerCase() === wanted) {
        const value = normalizeText(attributes.content ?? '');
        if (value) return { value, source: { method: 'meta', locator: `meta[${attribute}="${attributes[attribute]}"]`, raw: attributes.content ?? '' } };
      }
    }
  }
  return null;
}

function linkHref(context: HtmlContext, rel: string): Candidate | null {
  for (const element of context.$('link[href]').toArray() as Element[]) {
    const rels = (element.attribs?.rel ?? '').toLowerCase().split(/\s+/);
    if (!rels.includes(rel)) continue;
    const url = resolveHttpUrl(element.attribs?.href, context.baseUrl);
    if (url) return { value: url, source: { method: 'html-css', locator: `link[rel="${rel}"]`, raw: element.attribs?.href ?? '' } };
  }
  return null;
}

const comparable = (value: string): string => normalizeText(value).toLowerCase().replace(/\/$/, '');

/**
 * One value when every source agrees; every candidate, marked as a conflict,
 * when they differ. The extractor never picks a winner between publishers' claims.
 */
export function setCandidates(record: RecordHandle, field: string, candidates: Array<Candidate | null>): void {
  const found = candidates.filter((candidate): candidate is Candidate => candidate !== null && candidate.value !== '');
  if (!found.length) return;
  const distinct = [...new Map(found.map((candidate) => [comparable(candidate.value), candidate])).values()];
  if (distinct.length === 1) {
    const [only] = distinct;
    const note = found.length > 1 ? `The same value appears in ${found.map((candidate) => candidate.source.locator).join(', ')}.` : undefined;
    record.set(field, only!.value as JsonValue, { ...only!.source, ...(note && { note: truncate(note, 300) }) });
  } else {
    record.conflict(field, distinct.map((candidate) => ({ value: candidate.value, source: candidate.source })));
  }
}

/**
 * Page metadata from the document head and Open Graph / Twitter tags, with
 * conflicting candidates kept side by side.
 */
export function extractMetadata(context: HtmlContext): void {
  const { $, builder, baseUrl } = context;
  const record = builder.record('html:metadata', { group: 'metadata' });
  const titleElement = $('head > title, title').first();
  const title = normalizeText(titleElement.text());
  setCandidates(record, 'title', [
    title ? { value: title, source: { method: 'html-css', locator: 'title' } } : null,
    metaContent(context, 'og:title'), metaContent(context, 'twitter:title'),
  ]);
  setCandidates(record, 'description', [metaContent(context, 'description'), metaContent(context, 'og:description'), metaContent(context, 'twitter:description')]);
  const ogUrl = metaContent(context, 'og:url');
  setCandidates(record, 'canonical_url', [linkHref(context, 'canonical'), ogUrl ? { ...ogUrl, value: resolveHttpUrl(ogUrl.value, baseUrl) ?? '' } : null]);
  const ogImage = metaContent(context, 'og:image') ?? metaContent(context, 'og:image:url');
  const twitterImage = metaContent(context, 'twitter:image') ?? metaContent(context, 'twitter:image:src');
  setCandidates(record, 'image', [ogImage, twitterImage].map((candidate) => candidate ? { ...candidate, value: resolveHttpUrl(candidate.value, baseUrl) ?? '' } : null));
  setCandidates(record, 'site_name', [metaContent(context, 'og:site_name'), metaContent(context, 'application-name')]);
  setCandidates(record, 'author', [metaContent(context, 'author'), metaContent(context, 'article:author')]);
  const published = [metaContent(context, 'article:published_time'), metaContent(context, 'date'), metaContent(context, 'dc.date'),
    metaContent(context, 'pubdate')].map((candidate) => candidate && parseIsoDate(candidate.value) ? candidate : null);
  setCandidates(record, 'published_at', published);
  setCandidates(record, 'modified_at', [metaContent(context, 'article:modified_time'), metaContent(context, 'og:updated_time')]
    .map((candidate) => candidate && parseIsoDate(candidate.value) ? candidate : null));
  const lang = $('html').attr('lang');
  record.set('language', normalizeText(lang ?? '').slice(0, 35), { method: 'html-css', locator: 'html[lang]' });
  const keywords = metaContent(context, 'keywords');
  if (keywords) record.set('keywords', keywords.value.split(',').map((keyword) => normalizeText(keyword)).filter(Boolean).slice(0, 50), keywords.source);
  const robots = metaContent(context, 'robots');
  if (robots) record.set('robots', robots.value.toLowerCase(), robots.source);
  const generator = metaContent(context, 'generator');
  if (generator) record.set('generator', truncate(generator.value, 200), generator.source);
  const icon = linkHref(context, 'icon') ?? linkHref(context, 'shortcut');
  if (icon) record.set('favicon', icon.value, icon.source);
  const alternates = ($('link[rel~="alternate"][hreflang][href]').toArray() as Element[]).slice(0, 100)
    .map((element) => ({ hreflang: (element.attribs?.hreflang ?? '').slice(0, 35), url: resolveHttpUrl(element.attribs?.href, baseUrl) }))
    .filter((alternate) => alternate.url) as Array<{ hreflang: string; url: string }>;
  record.set('alternate_languages', alternates, { method: 'html-css', locator: 'link[rel~="alternate"][hreflang]' });
  const feeds = ($('link[rel~="alternate"][href]').toArray() as Element[])
    .filter((element) => /rss|atom|feed\+json/i.test(element.attribs?.type ?? ''))
    .map((element) => resolveHttpUrl(element.attribs?.href, baseUrl)).filter((url): url is string => Boolean(url)).slice(0, 20);
  record.set('feeds', feeds, { method: 'html-css', locator: 'link[rel~="alternate"][type]', note: 'Listed only; not fetched.' });
}
