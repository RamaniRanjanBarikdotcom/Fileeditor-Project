import { cssPath, elementText, isHidden, type Element } from '../dom';
import { truncate } from '../limits';
import { parsePrice } from '../values';
import type { HtmlContext } from './context';
import { imageSource } from './media';
import { metaContent } from './metadata';

const PRICE_HINT = /(?:^|[\s_-])(?:price|product-price|sale-price|current-price|price-current|price-now|price-value|amount)(?:$|[\s_-])/i;
const STOCK_TEXT = /\b(in stock|out of stock|sold out|available|unavailable|pre-?order|back-?order)\b/i;

/** True when the page publishes a product in structured markup (the structured engine reads it). */
export function hasStructuredProduct(context: HtmlContext): boolean {
  const { $ } = context;
  if ($('[itemtype*="schema.org/Product"], [typeof*="Product"]').length) return true;
  return ($('script[type="application/ld+json"]').toArray() as Element[]).some((script) => /"@type"\s*:\s*(?:\[[^\]]*)?"(?:schema:)?Product(?:Group)?"/.test($(script).text()));
}

/**
 * A product candidate from page layout when no structured product exists: the
 * main heading and a price element with a recognisable amount. Marked as a
 * heuristic; the currency is only set when the text names one currency.
 */
export function extractHtmlProduct(context: HtmlContext): void {
  if (hasStructuredProduct(context)) return;
  const { $, builder, baseUrl } = context;
  const candidates = ($('[class], [id]').toArray() as Element[]).filter((element) => {
    if (isHidden(element) || !PRICE_HINT.test(`${element.attribs?.class ?? ''} ${element.attribs?.id ?? ''}`)) return false;
    const text = elementText(element);
    return text.length > 0 && text.length <= 40 && /\d/.test(text) && /[$€£¥₹₩₺₽₪₫₦₱]|\b[A-Z]{3}\b/.test(text);
  });
  // Outermost price elements only: drop any candidate inside another candidate.
  // An ancestor walk, linear in the number of candidates (a pairwise search was quadratic).
  const candidateSet = new Set<Element>(candidates);
  const prices = candidates.filter((element) => {
    for (let up = element.parent as Element | null; up && up.type === 'tag'; up = up.parent as Element | null) {
      if (candidateSet.has(up)) return false;
    }
    return true;
  });
  const headings = $('h1');
  // Only a page with one heading and one price reads as one product; a listing has several prices.
  if (prices.length !== 1 || headings.length !== 1) return;
  const priceElement = prices[0]!;
  const heading = headings.get(0) as Element;
  const priceText = elementText(priceElement);
  const price = parsePrice(priceText);
  if (!price) return;
  const name = truncate(elementText(heading), 500);
  const note = 'Found by page layout (heading and price element), not structured data.';
  const priceLocator = cssPath($, priceElement) ?? '.price';
  const record = builder.record('html:product:1', { group: 'product', entityType: 'html-heuristic' });
  record.set('name', name, { method: 'html-css', locator: cssPath($, heading) ?? 'h1', note })
    .set('price', price.amount, { method: 'html-css', locator: priceLocator, raw: priceText, note })
    .set('currency', price.currency ?? '', { method: 'html-css', locator: priceLocator, raw: priceText })
    .set('price_text', truncate(priceText, 100), { method: 'html-css', locator: priceLocator });
  if (!price.currency && price.symbol) {
    record.set('currency_symbol', price.symbol, { method: 'html-css', locator: priceLocator, note: 'The symbol is shared by several currencies, so no currency code is given.' });
  }
  const container = $(priceElement).closest('main, article, [class*="product"], [id*="product"]').get(0) as Element | undefined;
  const imageElement = (container ? $(container).find('img').first().get(0) : undefined) as Element | undefined;
  const image = imageElement ? imageSource($, imageElement, baseUrl) : null;
  if (image && imageElement) record.set('image', image.url, { method: 'html-css', locator: cssPath($, imageElement) ?? 'img', note });
  else {
    const ogImage = metaContent(context, 'og:image');
    if (ogImage) record.set('image', ogImage.value, ogImage.source);
  }
  const stockElement = ($('[class*="stock"], [class*="availability"], [id*="stock"], [id*="availability"]').toArray() as Element[])
    .find((element) => STOCK_TEXT.test(elementText(element)));
  if (stockElement) {
    const stockText = elementText(stockElement);
    record.set('availability_text', truncate(stockText, 100), { method: 'html-css', locator: cssPath($, stockElement) ?? '.stock', note: 'As written on the page.' });
  }
  const skuElement = $('[class*="sku"], [id*="sku"]').first().get(0) as Element | undefined;
  if (skuElement) {
    const skuText = elementText(skuElement).replace(/^\s*sku\s*[:#]?\s*/i, '');
    if (skuText && skuText.length <= 64) record.set('sku', skuText, { method: 'html-css', locator: cssPath($, skuElement) ?? '.sku', raw: elementText(skuElement) });
  }
}
