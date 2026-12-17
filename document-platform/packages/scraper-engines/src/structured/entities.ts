import type { ExtractionWarning, JsonValue } from '@docconv/scraper-core';
import type { RecordBuilder, RecordHandle } from '../builder';
import { truncate } from '../limits';
import { normalizeText, parseIsoDate, parseLocaleNumber, resolveHttpUrl, schemaTerm } from '../values';
import { isNode, pathKey, propertyValues, type NodeIndex, type SdNode, type SdValue } from './nodes';

type Kind = 'text' | 'long-text' | 'url' | 'urls' | 'number' | 'integer' | 'date' | 'term' | 'terms' | 'name' | 'names' | 'address' | 'boolean';

interface FieldSpec {
  key: string;
  /** Property paths tried in order; the first with a value is used. */
  paths: string[];
  kind: Kind;
}

interface GroupSpec {
  group: string;
  matches: (types: string[]) => boolean;
  fields: FieldSpec[];
  /** Properties whose entities become child records. */
  children?: string[];
}

const f = (key: string, kind: Kind, ...paths: string[]): FieldSpec => ({ key, kind, paths: paths.length ? paths : [key] });
const has = (...names: string[]) => (types: string[]) => types.some((type) => names.includes(type));

const LOCAL_BUSINESS = ['LocalBusiness', 'Restaurant', 'Store', 'Hotel', 'Dentist', 'Physician', 'AutoRepair', 'BarOrPub', 'Bakery',
  'CafeOrCoffeeShop', 'FoodEstablishment', 'HealthAndBeautyBusiness', 'LodgingBusiness', 'ProfessionalService', 'RealEstateAgent',
  'ClothingStore', 'ElectronicsStore', 'GroceryStore', 'HomeAndConstructionBusiness', 'LegalService', 'MedicalBusiness', 'SportsActivityLocation'];
const ORGANIZATION = ['Organization', 'Corporation', 'NewsMediaOrganization', 'OnlineStore', 'OnlineBusiness', 'EducationalOrganization', 'NGO'];
const ARTICLE = ['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle', 'Report', 'AnalysisNewsArticle', 'OpinionNewsArticle', 'ReportageNewsArticle', 'LiveBlogPosting'];
const WEB_PAGE = ['WebPage', 'ItemPage', 'CollectionPage', 'AboutPage', 'ContactPage', 'SearchResultsPage', 'ProfilePage', 'CheckoutPage', 'MedicalWebPage', 'RealEstateListing'];

const ORGANIZATION_FIELDS = [f('name', 'text'), f('url', 'url'), f('logo', 'url'), f('telephone', 'text'), f('address', 'address'),
  f('same_as', 'urls', 'sameAs'), f('description', 'long-text')];

/** Order matters: the first group whose types match is used. */
const GROUPS: GroupSpec[] = [
  { group: 'product-group', matches: has('ProductGroup'), children: ['hasVariant', 'offers', 'aggregateRating', 'review'], fields: [
    f('name', 'text'), f('description', 'long-text'), f('product_group_id', 'text', 'productGroupID'), f('varies_by', 'terms', 'variesBy'),
    f('brand', 'name', 'brand'), f('url', 'url'), f('image', 'urls'), f('sku', 'text')] },
  { group: 'product', matches: has('Product', 'IndividualProduct', 'ProductModel', 'Vehicle', 'SomeProducts'), children: ['offers', 'aggregateRating', 'review'], fields: [
    f('name', 'text'), f('description', 'long-text'), f('sku', 'text'), f('gtin', 'text', 'gtin', 'gtin13', 'gtin12', 'gtin14', 'gtin8'),
    f('mpn', 'text'), f('brand', 'name', 'brand'), f('url', 'url'), f('image', 'urls'), f('category', 'name'), f('color', 'text'),
    f('size', 'name'), f('material', 'name'), f('product_group_id', 'text', 'inProductGroupWithID'), f('is_variant_of', 'name', 'isVariantOf')] },
  { group: 'aggregate-offer', matches: has('AggregateOffer'), children: ['offers'], fields: [
    f('low_price', 'number', 'lowPrice'), f('high_price', 'number', 'highPrice'), f('price_currency', 'text', 'priceCurrency'),
    f('offer_count', 'integer', 'offerCount'), f('availability', 'term')] },
  { group: 'offer', matches: has('Offer'), fields: [
    f('price', 'number', 'price', 'priceSpecification.price'), f('price_currency', 'text', 'priceCurrency', 'priceSpecification.priceCurrency'),
    f('availability', 'term'), f('item_condition', 'term', 'itemCondition'), f('url', 'url'), f('seller', 'name', 'seller'),
    f('price_valid_until', 'date', 'priceValidUntil'), f('sku', 'text'), f('gtin', 'text', 'gtin', 'gtin13', 'gtin12', 'gtin14', 'gtin8')] },
  { group: 'rating', matches: has('AggregateRating', 'Rating'), fields: [
    f('rating_value', 'number', 'ratingValue'), f('best_rating', 'number', 'bestRating'), f('worst_rating', 'number', 'worstRating'),
    f('rating_count', 'integer', 'ratingCount'), f('review_count', 'integer', 'reviewCount')] },
  { group: 'review', matches: has('Review', 'CriticReview', 'UserReview'), fields: [
    f('author', 'names', 'author'), f('rating_value', 'number', 'reviewRating.ratingValue'), f('best_rating', 'number', 'reviewRating.bestRating'),
    f('date_published', 'date', 'datePublished'), f('name', 'text'), f('body', 'long-text', 'reviewBody')] },
  { group: 'article', matches: has(...ARTICLE), children: ['review'], fields: [
    f('headline', 'text', 'headline', 'name'), f('author', 'names', 'author'), f('date_published', 'date', 'datePublished'),
    f('date_modified', 'date', 'dateModified'), f('publisher', 'name', 'publisher'), f('image', 'urls'), f('section', 'text', 'articleSection'),
    f('word_count', 'integer', 'wordCount'), f('url', 'url'), f('description', 'long-text'), f('in_language', 'text', 'inLanguage'),
    f('is_accessible_for_free', 'boolean', 'isAccessibleForFree'), f('body', 'long-text', 'articleBody')] },
  { group: 'local-business', matches: has(...LOCAL_BUSINESS), children: ['aggregateRating', 'review'], fields: [
    ...ORGANIZATION_FIELDS, f('opening_hours', 'terms', 'openingHours'), f('price_range', 'text', 'priceRange'),
    f('latitude', 'number', 'geo.latitude'), f('longitude', 'number', 'geo.longitude')] },
  { group: 'organization', matches: has(...ORGANIZATION), children: ['aggregateRating', 'review'], fields: ORGANIZATION_FIELDS },
  { group: 'person', matches: has('Person'), fields: [f('name', 'text'), f('url', 'url'), f('job_title', 'text', 'jobTitle'), f('same_as', 'urls', 'sameAs')] },
  { group: 'breadcrumb', matches: has('BreadcrumbList'), fields: [] },
  { group: 'item-list', matches: has('ItemList', 'OfferCatalog'), fields: [f('name', 'text'), f('number_of_items', 'integer', 'numberOfItems')] },
  { group: 'faq', matches: has('FAQPage'), fields: [f('name', 'text')] },
  { group: 'event', matches: (types) => types.some((type) => type === 'Event' || /\w+Event$/.test(type)), children: ['offers'], fields: [
    f('name', 'text'), f('start_date', 'date', 'startDate'), f('end_date', 'date', 'endDate'), f('event_status', 'term', 'eventStatus'),
    f('attendance_mode', 'term', 'eventAttendanceMode'), f('location', 'name', 'location'), f('address', 'address', 'location.address'),
    f('organizer', 'names', 'organizer'), f('url', 'url'), f('image', 'urls'), f('description', 'long-text')] },
  { group: 'web-page', matches: has(...WEB_PAGE), fields: [
    f('name', 'text'), f('url', 'url'), f('description', 'long-text'), f('date_published', 'date', 'datePublished'),
    f('date_modified', 'date', 'dateModified'), f('in_language', 'text', 'inLanguage')] },
];

export function groupOf(node: SdNode): GroupSpec | undefined {
  return GROUPS.find((spec) => spec.matches(node.types));
}

const ENTITY = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };

/** Publishers often HTML-escape JSON-LD strings; this undoes the common escapes only. */
export function decodeEntities(value: string): string {
  return value.replace(ENTITY, (match, decimal: string | undefined, hex: string | undefined, named: string | undefined) => {
    const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : -1;
    if (code >= 0) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    return NAMED[named!.toLowerCase()] ?? match;
  });
}

function stripTags(value: string): string {
  return value.replace(/<(?:script|style)[^>]*>[\s\S]*?<\/(?:script|style)>/gi, ' ').replace(/<[^>]{0,2000}>/g, ' ');
}

function text(value: SdValue, index: NodeIndex): string | null {
  const resolved = index.resolve(value);
  if (isNode(resolved)) {
    const name = resolved.props.get('name')?.[0];
    return name !== undefined && !isNode(name) ? normalizeText(decodeEntities(String(name))) : null;
  }
  return normalizeText(decodeEntities(String(resolved)));
}

function url(value: SdValue, index: NodeIndex, base: string): string | null {
  const resolved = index.resolve(value);
  if (isNode(resolved)) {
    for (const key of ['url', 'contentUrl', '@id']) {
      const inner = key === '@id' ? resolved.id : resolved.props.get(key)?.[0];
      if (typeof inner === 'string') return resolveHttpUrl(inner, base);
    }
    return null;
  }
  return typeof resolved === 'string' ? resolveHttpUrl(resolved, base) : null;
}

function address(value: SdValue, index: NodeIndex): string | null {
  const resolved = index.resolve(value);
  if (!isNode(resolved)) return text(resolved, index);
  const parts = ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode', 'addressCountry']
    .map((key) => { const item = resolved.props.get(key)?.[0]; return item === undefined ? null : text(item, index); })
    .filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(', ') : text(resolved, index);
}

interface Converted {
  value: JsonValue;
  raw: string;
  valid: boolean;
}

function convert(values: SdValue[], kind: Kind, index: NodeIndex, base: string): Converted | null {
  const first = values[0];
  if (first === undefined) return null;
  const raw = truncate(isNode(index.resolve(first)) ? (index.resolve(first) as SdNode).locator : String(first), 500);
  switch (kind) {
    case 'text': case 'name': {
      const value = text(first, index);
      return value ? { value: truncate(value, 2000), raw, valid: true } : null;
    }
    case 'long-text': {
      const value = text(first, index);
      return value ? { value: truncate(normalizeText(stripTags(value)), 20_000), raw: truncate(raw, 200), valid: true } : null;
    }
    case 'names': {
      const names = [...new Set(values.map((item) => text(item, index)).filter((item): item is string => Boolean(item)))].slice(0, 50);
      return names.length ? { value: names, raw, valid: true } : null;
    }
    case 'url': {
      const value = url(first, index, base);
      return value ? { value, raw, valid: true } : { value: raw, raw, valid: false };
    }
    case 'urls': {
      const urls = [...new Set(values.map((item) => url(item, index, base)).filter((item): item is string => Boolean(item)))].slice(0, 50);
      return urls.length ? { value: urls, raw, valid: true } : null;
    }
    case 'number': case 'integer': {
      const resolved = index.resolve(first);
      if (isNode(resolved)) return null;
      const value = typeof resolved === 'number' ? resolved : parseLocaleNumber(String(resolved));
      const valid = value !== null && (kind === 'number' || Number.isInteger(value));
      return valid ? { value, raw, valid } : { value: raw, raw, valid: false };
    }
    case 'date': {
      const value = text(first, index);
      if (!value) return null;
      return parseIsoDate(value) ? { value, raw, valid: true } : { value, raw, valid: false };
    }
    case 'term': {
      const value = text(first, index);
      return value ? { value: schemaTerm(value), raw, valid: true } : null;
    }
    case 'terms': {
      const terms = [...new Set(values.map((item) => text(item, index)).filter((item): item is string => Boolean(item)).map(schemaTerm))].slice(0, 50);
      return terms.length ? { value: terms, raw, valid: true } : null;
    }
    case 'address': {
      const value = address(first, index);
      return value ? { value: truncate(value, 1000), raw, valid: true } : null;
    }
    case 'boolean': {
      const resolved = index.resolve(first);
      if (typeof resolved === 'boolean') return { value: resolved, raw, valid: true };
      const textValue = String(resolved).toLowerCase();
      return textValue === 'true' || textValue === 'false' ? { value: textValue === 'true', raw, valid: true } : { value: raw, raw, valid: false };
    }
  }
}

export interface EntityContext {
  builder: RecordBuilder;
  index: NodeIndex;
  base: string;
  warnings: ExtractionWarning[];
  maxEntities: number;
}

function locatorFor(node: SdNode, path: string): string {
  return path.split('.').reduce((at, segment) => node.method === 'json-ld' ? pathKey(at, segment) : `${at} [itemprop|property=${segment}]`, node.locator);
}

function listItems(node: SdNode, context: EntityContext): Array<{ position: number | null; name: string | null; url: string | null }> {
  const items = (node.props.get('itemListElement') ?? []).slice(0, 500).map((value) => context.index.resolve(value));
  const list = items.map((item) => {
    if (!isNode(item)) return { position: null, name: text(item, context.index), url: null };
    const target = item.props.get('item')?.[0];
    const resolvedTarget = target === undefined ? undefined : context.index.resolve(target);
    const position = item.props.get('position')?.[0];
    const name = item.props.get('name')?.[0] ?? (isNode(resolvedTarget) ? resolvedTarget.props.get('name')?.[0] : undefined);
    return {
      position: typeof position === 'number' ? position : position === undefined ? null : parseLocaleNumber(String(position)),
      name: name === undefined ? null : text(name, context.index),
      url: (target !== undefined ? url(target, context.index, context.base) : null) ?? url(item, context.index, context.base),
    };
  });
  return list.sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER));
}

/**
 * Records for recognised schema.org entities. Values are what the publisher
 * states (status observed); nothing is verified and nothing is merged across
 * entities beyond JSON-LD's own @id identity.
 */
export class EntityMapper {
  private readonly emitted = new Set<SdNode>();
  private readonly children = new Set<SdNode>();
  private count = 0;
  readonly ignoredTypes = new Map<string, number>();

  constructor(private readonly context: EntityContext) {}

  /** Marks every entity that will be emitted under a parent, so it is not emitted twice. */
  planChildren(nodes: SdNode[]): void {
    for (const node of nodes) {
      const spec = groupOf(node);
      for (const property of spec?.children ?? []) {
        for (const value of node.props.get(property) ?? []) {
          const child = this.context.index.resolve(value);
          if (isNode(child) && child !== node && groupOf(child)) this.children.add(child);
        }
      }
    }
  }

  emitTopLevel(nodes: SdNode[]): void {
    for (const node of nodes) {
      if (this.children.has(node) || node.reference) continue;
      if (!groupOf(node)) {
        for (const type of node.types) this.ignoredTypes.set(type, (this.ignoredTypes.get(type) ?? 0) + 1);
        continue;
      }
      this.emit(node, undefined, undefined, 0);
    }
  }

  private emit(node: SdNode, parent: RecordHandle | undefined, parentNode: SdNode | undefined, depth: number): void {
    const spec = groupOf(node);
    if (!spec || this.emitted.has(node) || depth > 6) return;
    if (this.count >= this.context.maxEntities) {
      if (this.count === this.context.maxEntities) this.context.warnings.push({ code: 'ENTITY_LIMIT_REACHED', message: `Only the first ${this.context.maxEntities} structured entities were recorded.` });
      this.count++;
      return;
    }
    this.emitted.add(node);
    this.count++;
    const prefix = node.method === 'json-ld' ? 'jsonld' : node.method;
    const record = this.context.builder.record(`sd:${prefix}:${spec.group}:${this.count}`, {
      group: spec.group, entityType: node.types[0] ?? spec.group, ...(node.id && { sourceEntityId: node.id }), ...(parent && { parentId: parent.id }),
    });
    const accessible = node.props.get('isAccessibleForFree')?.[0];
    const restricted = accessible === false || String(accessible).toLowerCase() === 'false';
    for (const field of spec.fields) {
      if (field.key === 'body' && spec.group === 'article' && restricted) {
        record.missing('body', 'The publisher marks the article as not freely accessible; its body is not extracted.');
        continue;
      }
      for (const path of field.paths) {
        const values = propertyValues(node, path, this.context.index);
        const converted = convert(values, field.kind, this.context.index, this.context.base);
        if (!converted) continue;
        record.set(field.key, converted.value, {
          method: node.method, locator: locatorFor(node, path), raw: converted.raw,
          ...(!converted.valid && { status: 'invalid' as const, note: `The published value is not a valid ${field.kind}.` }),
        });
        break;
      }
    }
    this.specialFields(spec.group, node, record);
    if (spec.group === 'offer' && parentNode && groupOf(parentNode)?.group === 'product') this.checkVariant(node, parentNode, record);
    for (const property of spec.children ?? []) {
      for (const value of (node.props.get(property) ?? []).slice(0, 100)) {
        const child = this.context.index.resolve(value);
        if (isNode(child) && child !== node) this.emit(child, record, node, depth + 1);
      }
    }
  }

  private specialFields(group: string, node: SdNode, record: RecordHandle): void {
    const locator = (path: string) => locatorFor(node, path);
    if (group === 'breadcrumb' || group === 'item-list') {
      const items = listItems(node, this.context).map((item) => ({ position: item.position, name: item.name, url: item.url }));
      record.set('items', items, { method: node.method, locator: locator('itemListElement') });
    }
    if (group === 'faq') {
      const questions = (node.props.get('mainEntity') ?? []).slice(0, 100).map((value) => this.context.index.resolve(value)).filter(isNode)
        .map((question) => {
          const answer = propertyValues(question, 'acceptedAnswer.text', this.context.index)[0];
          const name = question.props.get('name')?.[0] ?? question.props.get('text')?.[0];
          return {
            question: name === undefined ? null : text(name, this.context.index),
            answer: answer === undefined ? null : truncate(normalizeText(stripTags(text(answer, this.context.index) ?? '')), 5000),
          };
        }).filter((item) => item.question);
      record.set('questions', questions, { method: node.method, locator: locator('mainEntity') });
    }
  }

  /**
   * An offer whose SKU differs from its product's SKU describes another item (often
   * another variant). It is kept, marked as a conflict, and never read as the
   * product's own price.
   */
  private checkVariant(offer: SdNode, product: SdNode, record: RecordHandle): void {
    const offerSku = offer.props.get('sku')?.[0];
    const productSku = product.props.get('sku')?.[0];
    if (offerSku === undefined || productSku === undefined || isNode(offerSku) || isNode(productSku)) return;
    if (String(offerSku).trim() === String(productSku).trim()) return;
    const field = record.record.fields.sku;
    if (field) {
      field.status = 'conflict';
      for (const id of field.evidenceIds) {
        const item = this.context.builder.evidence.find((evidence) => evidence.id === id);
        if (item) { item.status = 'conflict'; item.note = `Differs from the product's SKU (${truncate(String(productSku), 60)}).`; }
      }
    }
    record.set('matches_product', false, { method: offer.method, locator: locatorFor(offer, 'sku'), status: 'conflict',
      note: 'The offer names a different SKU from its product, so it is not treated as this product\'s offer.' });
    this.context.warnings.push({ code: 'VARIANT_MISMATCH', message: `An offer for SKU ${truncate(String(offerSku), 60)} sits under a product with SKU ${truncate(String(productSku), 60)}.` });
  }
}
