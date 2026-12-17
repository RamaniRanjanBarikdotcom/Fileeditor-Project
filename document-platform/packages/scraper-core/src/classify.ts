import {
  SOCIAL_PLATFORMS, type AccessPolicy, type ExtractionTarget, type SocialPlatform,
  type TargetClassification, type TargetType,
} from './contracts';

/** Hosts (and their subdomains) that identify a social platform. */
const SOCIAL_HOSTS: ReadonlyArray<readonly [string, SocialPlatform]> = [
  ['x.com', 'x'], ['twitter.com', 'x'], ['t.co', 'x'],
  ['facebook.com', 'facebook'], ['fb.com', 'facebook'], ['fb.me', 'facebook'],
  ['instagram.com', 'instagram'], ['linkedin.com', 'linkedin'], ['lnkd.in', 'linkedin'],
  ['tiktok.com', 'tiktok'], ['youtube.com', 'youtube'], ['youtu.be', 'youtube'],
  ['reddit.com', 'reddit'], ['redd.it', 'reddit'], ['threads.net', 'threads'], ['threads.com', 'threads'],
  ['bsky.app', 'bluesky'], ['mastodon.social', 'mastodon'], ['pinterest.com', 'pinterest'], ['pin.it', 'pinterest'],
  ['snapchat.com', 'snapchat'],
];

const DOCUMENT_EXTENSION = /\.(pdf|docx?|xlsx?|csv|pptx?|odt|ods|odp|rtf|epub)$/i;
const FEED_PATH = /(?:^|\/)(?:feed|rss|atom)(?:\.xml)?\/?$|\.(?:rss|atom)$/i;
const API_PATH = /^\/(?:api|graphql)(?:\/|$)|\.json$/i;
const PRODUCT_PATH = /\/(?:products?|item|itm|dp|gp\/product)\/[^/]+/i;
const COLLECTION_PATH = /\/(?:collections?|category|categories|catalog|shop|c)(?:\/[^/]+)?\/?$/i;
const ARTICLE_PATH = /\/(?:blog|news|articles?|posts?|stories)\/[^/]+|\/\d{4}\/\d{2}\/[^/]+/i;

export const DEFAULT_ACCESS_POLICY: AccessPolicy = {
  policyVersion: 'public-crawl-v1',
  acceptedVersion: null,
  robots: 'respect',
  stopOnChallenge: true,
  stopOnAuthorizationRequired: true,
  connectorOnlyPlatforms: [...SOCIAL_PLATFORMS],
  blockedPlatforms: [],
};

export interface ClassificationInput {
  policy?: AccessPolicy;
  /** Permitted metadata already obtained by an approved path (never fetched here). */
  contentType?: string;
}

function normalizedHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, '');
}

export function socialPlatformForHost(host: string): SocialPlatform | undefined {
  const name = host.toLowerCase().replace(/\.$/, '');
  return SOCIAL_HOSTS.find(([domain]) => name === domain || name.endsWith(`.${domain}`))?.[1];
}

function byContentType(contentType: string): TargetType | undefined {
  const type = contentType.split(';', 1)[0]!.trim().toLowerCase();
  if (/^(application\/(pdf|msword|vnd\.openxmlformats-officedocument\.|vnd\.ms-|vnd\.oasis\.opendocument\.|rtf|epub)|text\/csv)/.test(type)) return 'document';
  if (/^application\/(rss|atom)\+xml$/.test(type)) return 'feed';
  if (type === 'application/json' || type.endsWith('+json')) return 'api-endpoint';
  return undefined;
}

function byPath(url: URL): { type: TargetType; detail: string } | undefined {
  const path = url.pathname;
  if (DOCUMENT_EXTENSION.test(path)) return { type: 'document', detail: 'path has a document file extension' };
  if (FEED_PATH.test(path)) return { type: 'feed', detail: 'path looks like an RSS or Atom feed' };
  if (normalizedHost(url).startsWith('api.') || API_PATH.test(path)) return { type: 'api-endpoint', detail: 'host or path looks like an API endpoint' };
  if (PRODUCT_PATH.test(path)) return { type: 'ecommerce-product', detail: 'path looks like a product page' };
  if (COLLECTION_PATH.test(path)) return { type: 'ecommerce-collection', detail: 'path looks like a category or collection page' };
  if (ARTICLE_PATH.test(path)) return { type: 'article', detail: 'path looks like an article or post' };
  if (path === '/' || path === '') return { type: 'generic-webpage', detail: 'site root' };
  return undefined;
}

/**
 * Deterministic and offline. A URL pattern suggests a type; it does not prove
 * the page's content, so pattern-based results carry certainty `pattern-only`.
 */
export function classifyTarget(target: ExtractionTarget, input: ClassificationInput = {}): TargetClassification {
  const policy = input.policy ?? DEFAULT_ACCESS_POLICY;
  // Social platforms: forbidden by the operator (restricted), or reachable only through an
  // approved connector (connector-required). Never the generic crawler; never a fallback.
  const socialPolicy = (platform: SocialPlatform): Pick<TargetClassification, 'policy' | 'policyReason'> =>
    policy.blockedPlatforms.includes(platform)
      ? { policy: 'restricted', policyReason: `The operator's access policy does not permit ${platform}.` }
      : { policy: 'connector-required', policyReason: `${platform} is read only through an approved connector (Phases 07–08), never by the generic crawler.` };
  switch (target.kind) {
    case 'document':
      return { targetKind: 'document', type: 'document', reason: 'Declared document reference.',
        evidence: [{ source: 'declared-kind', detail: 'document' }], certainty: 'declared',
        policy: 'unsupported', policyReason: 'No document engine is implemented yet (planned for Phase 09).' };
    case 'api':
      return { targetKind: 'api', type: 'api-endpoint', reason: 'Declared API target.', host: normalizedHost(new URL(target.url)),
        evidence: [{ source: 'declared-kind', detail: `api (${target.format})` }], certainty: 'declared',
        policy: 'unsupported', policyReason: 'No API engine is implemented yet (planned for Phase 07).' };
    case 'feed':
      return { targetKind: 'feed', type: 'feed', reason: 'Declared feed target.', host: normalizedHost(new URL(target.url)),
        evidence: [{ source: 'declared-kind', detail: 'feed' }], certainty: 'declared',
        policy: 'unsupported', policyReason: 'No feed engine is implemented yet (planned for Phase 07).' };
    case 'social':
      return { targetKind: 'social', type: 'social', reason: `Declared ${target.platform} target.`, platform: target.platform,
        host: normalizedHost(new URL(target.url)), evidence: [{ source: 'declared-kind', detail: target.platform }], certainty: 'declared',
        ...socialPolicy(target.platform) };
    case 'url':
      break;
  }
  const url = new URL(target.url);
  const host = normalizedHost(url);
  const platform = socialPlatformForHost(host);
  if (platform) {
    return { targetKind: 'url', type: 'social', reason: `The host belongs to ${platform}.`, platform, host,
      evidence: [{ source: 'known-host', detail: host }], certainty: 'known-host', ...socialPolicy(platform) };
  }
  const evidence: TargetClassification['evidence'] = [];
  let type: TargetType = 'unknown';
  let certainty: TargetClassification['certainty'] = 'unknown';
  let reason = 'No permitted signal identifies the page type.';
  const fromHeader = input.contentType ? byContentType(input.contentType) : undefined;
  if (input.contentType) evidence.push({ source: 'content-type', detail: input.contentType.slice(0, 100) });
  const fromPath = byPath(url);
  if (fromHeader) {
    type = fromHeader;
    certainty = 'observed-metadata';
    reason = `The response content type indicates ${fromHeader}.`;
  } else if (fromPath) {
    type = fromPath.type;
    certainty = 'pattern-only';
    reason = `The ${fromPath.detail}; the content itself is unverified.`;
    evidence.push({ source: fromPath.type === 'document' ? 'file-extension' : 'url-pattern', detail: fromPath.detail });
  } else if (input.contentType && /^text\/html/i.test(input.contentType)) {
    type = 'generic-webpage';
    certainty = 'observed-metadata';
    reason = 'The response content type is HTML.';
  }
  return { targetKind: 'url', type, reason, host, evidence, certainty, policy: 'allowed',
    policyReason: 'Public web address; robots.txt, challenges and access denials are enforced during the crawl.' };
}

