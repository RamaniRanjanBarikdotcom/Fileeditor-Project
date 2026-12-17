import type { RecordBuilder } from '../builder';
import type { CheerioAPI, Element } from '../dom';
import { truncate } from '../limits';
import { fieldKeyFrom, normalizeText, resolveHttpUrl } from '../values';

const URL_PROPERTIES = /(?:^|:)(?:url|image|image:url|image:secure_url|video|video:url|audio|player|site)$/;

/**
 * Open Graph (og:, product:, article:, …) and Twitter Card tags as published.
 * Repeated properties (several og:image) become lists. Values are the page's own
 * claims, not verified facts.
 */
export function extractSocialMetadata($: CheerioAPI, builder: RecordBuilder, base: string): void {
  const groups: Array<{ id: string; group: string; test: (name: string) => boolean; entityType: string }> = [
    { id: 'sd:open-graph', group: 'open-graph', entityType: 'OpenGraph', test: (name) => /^(?:og|product|article|book|profile|music|video|fb):/.test(name) },
    { id: 'sd:twitter-card', group: 'twitter-card', entityType: 'TwitterCard', test: (name) => name.startsWith('twitter:') },
  ];
  for (const spec of groups) {
    const values = new Map<string, { values: string[]; locator: string; raw: string }>();
    for (const element of ($('meta[content]').toArray() as Element[]).slice(0, 2000)) {
      const name = ((element.attribs?.property ?? element.attribs?.name) ?? '').toLowerCase().trim();
      if (!name || !spec.test(name)) continue;
      const content = normalizeText(element.attribs?.content ?? '');
      if (!content) continue;
      const value = spec.group === 'twitter-card' && name === 'twitter:site' ? content
        : URL_PROPERTIES.test(name) && !content.startsWith('@') ? resolveHttpUrl(content, base) : truncate(content, 2000);
      if (!value) continue;
      const entry = values.get(name) ?? { values: [], locator: `meta[property="${name}"]`, raw: element.attribs?.content ?? '' };
      if (!entry.values.includes(value) && entry.values.length < 20) entry.values.push(value);
      values.set(name, entry);
    }
    if (!values.size) continue;
    const record = builder.record(spec.id, { group: spec.group, entityType: spec.entityType });
    for (const [name, entry] of [...values].slice(0, 100)) {
      const key = fieldKeyFrom(name.replace(/:/g, '_'));
      if (!key) continue;
      record.set(key, entry.values.length > 1 ? entry.values : entry.values[0]!, { method: 'meta', locator: entry.locator, raw: entry.raw });
    }
  }
}
