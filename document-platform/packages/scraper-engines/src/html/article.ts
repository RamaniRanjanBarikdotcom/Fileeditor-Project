import { cssPath, classAndId, elementText, isHidden, safeOuterHtml, type AnyNode, type Element } from '../dom';
import { truncate } from '../limits';
import { isJsonObject, parseJsonSafely, unwrapScriptJson } from '../safe-json';
import { normalizeText, parseIsoDate } from '../values';
import { warn, type HtmlContext } from './context';
import { metaContent } from './metadata';

/**
 * Main-content detection in the spirit of Mozilla Readability (paragraph scoring,
 * class and id hints, link density), implemented on the inert parse tree instead
 * of adding a DOM implementation. Deterministic: the same HTML gives the same result.
 */
const UNLIKELY = /(?:^|[\s_-])(?:comment|comments|sidebar|footer|foot|nav|navbar|menu|breadcrumb|share|sharing|social|advert|ads?|sponsor|promo|related|recommend|cookie|consent|banner|subscribe|newsletter|popup|modal|masthead|disqus|widget|pagination|pager|skip)(?:$|[\s_-])/;
const POSITIVE = /(?:^|[\s_-])(?:article|body|content|entry|main|post|text|story|blog|hentry|page)(?:$|[\s_-])/;
const NEGATIVE = /(?:^|[\s_-])(?:hidden|byline|meta|caption|footnote|outbrain|shoutbox|tags|tool|author-bio)(?:$|[\s_-])/;
const PAYWALL = /(?:^|[\s_-])(?:paywall|premium-content|subscriber-only|metered)(?:$|[\s_-])/;
const STRUCTURAL = new Set(['script', 'style', 'nav', 'header', 'footer', 'aside', 'form', 'noscript', 'template', 'iframe', 'svg', 'button', 'select']);
const BLOCKS = 'h1, h2, h3, h4, h5, h6, p, li, pre, blockquote, figcaption, dt, dd';
/** Blocks reported as their own fields (title, byline, date), not repeated in the text. */
const NOT_TEXT = /(?:^|[\s_-])(?:byline|author|dateline|date|meta|posted-on|entry-meta)(?:$|[\s_-])/;

/**
 * Removes, before any HTML extraction, the sections a publisher marks as not
 * freely accessible (schema.org isAccessibleForFree=false with hasPart.cssSelector)
 * and paywall containers. Extraction never reports what the publisher restricts,
 * even when the bytes were served. Returns what was done, for warnings.
 */
export function removeRestrictedSections(context: Pick<HtmlContext, '$' | 'limits' | 'warnings'>): { restricted: boolean; removed: number } {
  const { $ } = context;
  const selectors: string[] = [];
  let restricted = false;
  for (const script of (context.$('script[type="application/ld+json"]').toArray() as Element[]).slice(0, context.limits.maxJsonBlocks)) {
    let data;
    try {
      data = parseJsonSafely(unwrapScriptJson($(script).text()), context.limits);
    } catch {
      continue;
    }
    const nodes = Array.isArray(data) ? data : isJsonObject(data) && Array.isArray(data['@graph']) ? data['@graph'] : [data];
    for (const node of nodes) {
      if (!isJsonObject(node)) continue;
      const free = node.isAccessibleForFree;
      if (free === false || free === 'False' || free === 'false') {
        restricted = true;
        for (const part of Array.isArray(node.hasPart) ? node.hasPart : [node.hasPart]) {
          if (isJsonObject(part) && typeof part.cssSelector === 'string' && /^[.#]?[A-Za-z][\w-]{0,99}$/.test(part.cssSelector)) selectors.push(part.cssSelector);
        }
      }
    }
  }
  const targets = new Set<Element>();
  for (const selector of selectors) for (const node of $(selector).toArray() as Element[]) targets.add(node);
  for (const node of $('body *').toArray() as Element[]) if (node.type === 'tag' && PAYWALL.test(classAndId(node))) targets.add(node);
  for (const node of targets) $(node).remove();
  if (restricted || targets.size) {
    warn(context, 'CONTENT_RESTRICTED', targets.size
      ? `${targets.size} section(s) the publisher marks as restricted were left out of extraction.`
      : 'The publisher marks this page as not freely accessible; only the freely served content was read.');
  }
  return { restricted, removed: targets.size };
}

function linkDensity(element: Element, textLength: number): number {
  if (!textLength) return 0;
  let linkChars = 0;
  const stack: AnyNode[] = [...element.children];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.type !== 'tag') continue;
    if ((node as Element).name === 'a') linkChars += elementText(node).length;
    else stack.push(...(node as Element).children);
  }
  return Math.min(1, linkChars / textLength);
}

function classWeight(element: Element): number {
  const hints = classAndId(element);
  let weight = 0;
  if (POSITIVE.test(hints)) weight += 25;
  if (NEGATIVE.test(hints)) weight -= 25;
  if (UNLIKELY.test(hints) && !POSITIVE.test(hints)) weight -= 50;
  return weight;
}

function insideStructural(element: Element): boolean {
  for (let up = element.parent as Element | null; up && up.type === 'tag'; up = up.parent as Element | null) {
    if (STRUCTURAL.has(up.name) || isHidden(up)) return true;
    const role = up.attribs?.role;
    if (role === 'navigation' || role === 'banner' || role === 'contentinfo' || role === 'complementary') return true;
  }
  return false;
}

export interface MainContent {
  element: Element;
  text: string;
  score: number;
}

export function findMainContent(context: HtmlContext): MainContent | null {
  const { $ } = context;
  const scores = new Map<Element, number>();
  for (const paragraph of $('p, pre, td, blockquote').toArray() as Element[]) {
    if (isHidden(paragraph) || insideStructural(paragraph)) continue;
    const text = elementText(paragraph);
    if (text.length < 25) continue;
    const score = text.split(/[,،、，]/).length + Math.min(Math.floor(text.length / 100), 3);
    const parent = paragraph.parent as Element | null;
    const grandparent = parent?.parent as Element | null;
    if (parent && parent.type === 'tag') scores.set(parent, (scores.get(parent) ?? classWeight(parent)) + score);
    if (grandparent && grandparent.type === 'tag') scores.set(grandparent, (scores.get(grandparent) ?? classWeight(grandparent)) + score / 2);
  }
  let best: { element: Element; score: number } | null = null;
  for (const [element, raw] of scores) {
    const score = raw * (1 - linkDensity(element, elementText(element).length));
    // Ties go to the earlier element, so the result does not depend on map order.
    if (!best || score > best.score) best = { element, score };
  }
  if (!best || best.score < 5) return null;
  // A single semantic <article> or <main> holding the best candidate is the better boundary.
  for (let up = best.element.parent as Element | null; up && up.type === 'tag'; up = up.parent as Element | null) {
    if ((up.name === 'article' || up.name === 'main') && $(up.name).length === 1) { best = { element: up, score: best.score }; break; }
  }
  const text = readableText(context, best.element);
  if (text.length < 140) return null;
  return { element: best.element, text, score: best.score };
}

/** Paragraph-level text of a content element, outermost blocks only, blank-line separated. */
export function readableText(context: HtmlContext, element: Element): string {
  const blocks = context.$(element).find(BLOCKS).toArray() as Element[];
  const blockSet = new Set<AnyNode>(blocks);
  const kept = blocks.filter((block) => {
    if (isHidden(block) || block.name === 'h1' || NOT_TEXT.test(classAndId(block))) return false;
    for (let up = block.parent as Element | null; up && up !== element && up.type === 'tag'; up = up.parent as Element | null) {
      if (blockSet.has(up) || STRUCTURAL.has(up.name) || isHidden(up)) return false;
    }
    return true;
  });
  const text = kept.map((block) => elementText(block)).filter(Boolean);
  return text.length ? text.join('\n\n') : elementText(element, { skipHidden: true });
}

/** An article record from the main content: title, byline, dates, text and a sanitised fragment. */
export function extractArticle(context: HtmlContext): void {
  const main = findMainContent(context);
  if (!main) {
    warn(context, 'NO_MAIN_CONTENT', 'No article-like main content was found in the static HTML.');
    return;
  }
  const { $, builder, limits } = context;
  const locator = cssPath($, main.element) ?? main.element.name;
  const text = truncate(main.text, limits.maxFieldChars);
  const record = builder.record('html:article', { group: 'article' });
  const heading = ($(main.element).find('h1').first().get(0) ?? $('h1').first().get(0)) as Element | undefined;
  if (heading) record.set('title', truncate(elementText(heading), 500), { method: 'html-css', locator: cssPath($, heading) ?? 'h1' });
  const bylineElement = $('[rel="author"], [itemprop="author"], .byline, .author, [class*="byline"]').first().get(0) as Element | undefined;
  if (bylineElement) {
    const raw = elementText(bylineElement);
    record.set('byline', truncate(raw.replace(/^by\s+/i, ''), 200), { method: 'html-css', locator: cssPath($, bylineElement) ?? '.byline', raw });
  }
  const time = ($(main.element).find('time[datetime]').first().get(0) ?? $('time[datetime]').first().get(0)) as Element | undefined;
  const datetime = time?.attribs?.datetime;
  if (time && datetime && parseIsoDate(datetime)) {
    record.set('published_at', datetime, { method: 'html-css', locator: cssPath($, time) ?? 'time[datetime]', note: 'First <time datetime> in the content.' });
  } else {
    const meta = metaContent(context, 'article:published_time');
    if (meta && parseIsoDate(meta.value)) record.set('published_at', meta.value, meta.source);
  }
  const words = text.split(/\s+/).filter(Boolean).length;
  record.set('text', text, { method: 'dom', locator, note: 'Main content chosen by paragraph scoring and link density.' })
    .set('word_count', words, { method: 'dom', locator })
    .set('excerpt', truncate(text.split('\n\n').find((paragraph) => paragraph.length >= 40) ?? text, 300), { method: 'dom', locator })
    .set('html', safeOuterHtml($, main.element, limits.maxHtmlFieldChars), { method: 'dom', locator, note: 'Scripts, event handlers, frames and forms removed.' })
    .set('language', normalizeText($('html').attr('lang') ?? '').slice(0, 35), { method: 'html-css', locator: 'html[lang]' })
    .set('content_selector', locator, { method: 'dom', locator });
}
