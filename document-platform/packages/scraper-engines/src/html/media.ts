import type { CheerioAPI, Element } from '../dom';
import { parseSrcset, resolveHttpUrl } from '../values';

/** Attributes lazy-loading libraries use for the real image address, in preference order. */
const LAZY_SRC = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-url', 'data-hi-res-src', 'data-full-src'];
const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset'];

export interface ImageSource {
  url: string;
  /** The attribute the address came from. */
  attribute: string;
  srcset: string[];
  lazy: boolean;
}

/** A placeholder: no real image (data URI, blank or a known spacer). */
function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  return !trimmed || /^data:/i.test(trimmed) || /(?:^|\/)(?:blank|spacer|pixel|placeholder|transparent|lazy)\.(?:gif|png|svg)(?:$|\?)/i.test(trimmed);
}

/**
 * The best address for an image element: lazy-loading attributes over a
 * placeholder src, the largest srcset candidate when there is no src, and
 * <picture><source srcset> for picture elements. Nothing is downloaded.
 */
export function imageSource($: CheerioAPI, element: Element, base: string): ImageSource | null {
  const target = element.name === 'img' || element.name === 'source' ? element
    : ($(element).find('img').first().get(0) as Element | undefined) ?? element;
  const attributes = target.attribs ?? {};
  const srcsetCandidates = [
    ...parseSrcset(attributes.srcset, base),
    ...LAZY_SRCSET.flatMap((name) => parseSrcset(attributes[name], base)),
  ];
  const picture = target.parent && target.parent.type === 'tag' && (target.parent as Element).name === 'picture' ? target.parent as Element : null;
  if (picture) {
    $(picture).children('source').each((_index, source) => {
      srcsetCandidates.push(...parseSrcset((source as Element).attribs?.srcset ?? (source as Element).attribs?.['data-srcset'], base));
    });
  }
  const srcset = [...new Set(srcsetCandidates.map((candidate) => candidate.url))].slice(0, 30);
  const largest = [...srcsetCandidates].sort((a, b) => b.weight - a.weight)[0];
  for (const name of LAZY_SRC) {
    const url = !isPlaceholder(attributes[name]) ? resolveHttpUrl(attributes[name], base) : null;
    if (url) return { url, attribute: name, srcset, lazy: true };
  }
  if (!isPlaceholder(attributes.src)) {
    const url = resolveHttpUrl(attributes.src, base);
    if (url) return { url, attribute: 'src', srcset, lazy: attributes.loading === 'lazy' };
  }
  if (largest) return { url: largest.url, attribute: 'srcset', srcset, lazy: !attributes.srcset };
  return null;
}
