import { load } from 'cheerio';
import { setTimeout as sleep } from 'node:timers/promises';

export const crawlerName = 'AppToolkitLabCrawler';
export const responseLimitBytes = 512 * 1024;
export type CrawlResponse = {
  status: number; body: string; location?: string; contentType?: string; challenge?: boolean;
  /** The upstream Retry-After header, passed through by the egress for 429 responses. */
  retryAfter?: string;
};
export type CrawlPage = { url: string; title: string; status: number };
type FetchPage = (url: URL, signal: AbortSignal) => Promise<CrawlResponse>;
type DomainRedis = {
  set(key: string, value: string, mode: 'PX', expires: number, condition: 'NX'): Promise<string | null>;
  pttl(key: string): Promise<number>;
};

/** Bounded 429 handling: retries per address, the longest Retry-After honoured, the wait without one. */
export const RATE_LIMIT_POLICY = { maxRetries: 2, maxWaitMs: 30_000, defaultWaitMs: 5_000 } as const;
/** After this many protected (401) pages the crawl stops requesting more pages and keeps what it has. */
export const MAX_PROTECTED_PAGES = 3;

export interface CrawlOptions {
  /** Called for each discovered page that answered 401; that page and its path branch are skipped. */
  onProtectedPage?: (url: URL) => void;
  rateLimit?: { maxRetries: number; maxWaitMs: number; defaultWaitMs: number };
}

/** Retry-After as milliseconds (delta-seconds or an HTTP date); undefined when absent or invalid. */
export function retryAfterMs(value: string | undefined, now = Date.now()): number | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (/^\d{1,9}$/.test(trimmed)) return Number(trimmed) * 1000;
  // HTTP dates in the IMF-fixdate form senders must use (RFC 9110 §5.6.7).
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(trimmed)) return undefined;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

export class CrawlPolicyError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export async function reserveDomainSlot(redis: DomainRedis, url: URL, delayMs: number, signal: AbortSignal) {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  const key = `scraper:host-rate:${hostname}`;
  for (;;) {
    signal.throwIfAborted();
    if (await redis.set(key, '1', 'PX', delayMs, 'NX')) return;
    await sleep(Math.max(10, await redis.pttl(key)), undefined, { signal });
  }
}

function normalizePath(path: string) {
  return encodeURI(path).replace(/%25([\da-f]{2})/gi, '%$1').replace(/%([\da-f]{2})/gi, (_, value: string) => {
    const char = String.fromCharCode(Number.parseInt(value, 16));
    return /^[a-z0-9._~-]$/i.test(char) ? char : `%${value.toUpperCase()}`;
  });
}

function matches(rule: string, path: string) {
  const exact = rule.endsWith('$');
  const parts = (exact ? rule.slice(0, -1) : rule).split('*');
  const first = parts.shift()!;
  if (!path.startsWith(first)) return false;
  if (parts.length === 0) return !exact || path.length === first.length;
  let index = first.length;
  const last = exact ? parts.pop()! : '';
  const end = path.length - last.length;
  if (!path.endsWith(last) || end < index) return false;
  for (const part of parts) {
    if (!part) continue;
    const found = path.indexOf(part, index);
    if (found < 0 || found + part.length > end) return false;
    index = found + part.length;
  }
  return true;
}

export function robotsPermit(body: string, target: URL) {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let group: typeof groups[number] = { agents: [], rules: [] };
  let hasDirectives = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.split('#', 1)[0]?.match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!line) continue;
    const field = line[1]?.toLowerCase();
    const value = line[2] ?? '';
    if (field === 'user-agent') {
      if (hasDirectives) {
        groups.push(group);
        group = { agents: [], rules: [] };
        hasDirectives = false;
      }
      group.agents.push(value.toLowerCase());
    } else if (group.agents.length && (field === 'allow' || field === 'disallow')) {
      hasDirectives = true;
      if (value.startsWith('/')) group.rules.push({ allow: field === 'allow', path: normalizePath(value) });
    }
  }
  if (group.agents.length) groups.push(group);
  const specific = groups.filter(({ agents }) => agents.includes(crawlerName.toLowerCase()));
  const applicable = specific.length ? specific : groups.filter(({ agents }) => agents.includes('*'));
  const path = normalizePath(target.pathname + target.search);
  let longest = -1;
  let permitted = true;
  for (const { rules } of applicable) {
    for (const rule of rules) {
      const length = rule.path.replace(/[*$]/g, '').length;
      if ((length > longest || length === longest && rule.allow) && matches(rule.path, path)) {
        longest = length;
        permitted = rule.allow;
      }
    }
  }
  return permitted;
}

/** Bot challenges, including ones served with status 200. Shared with the HTTP acquisition engine. */
export function challengePage(response: Pick<CrawlResponse, 'status' | 'body' | 'challenge'>) {
  return response.challenge || /cf-chl-|\/cdn-cgi\/challenge-platform|<title>\s*(Just a moment|Attention Required|Verify you are human)/i.test(response.body)
    || ((response.status === 403 || response.status === 429) && /captcha|verify (?:you are|that you are) human/i.test(response.body));
}

function targetOnOrigin(raw: string, from: URL, origin: string) {
  try {
    const url = new URL(raw, from);
    url.hash = '';
    return url.origin === origin && !url.username && !url.password && url.href.length <= 4096 ? url : null;
  } catch {
    return null;
  }
}

/** The protected branch of a 401 page: the page itself and every path below it. */
function inBranch(url: URL, branch: string) {
  return url.pathname === branch || url.pathname.startsWith(branch.endsWith('/') ? branch : `${branch}/`);
}

export async function crawl(start: string, maxPages: number, fetchPage: FetchPage, signal: AbortSignal,
  options: CrawlOptions = {}): Promise<CrawlPage[]> {
  const rateLimit = options.rateLimit ?? RATE_LIMIT_POLICY;
  // 429: wait for Retry-After (bounded) and ask again; never wait longer than the bound.
  const fetchRespectingRateLimit = async (url: URL) => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetchPage(url, signal);
      if (response.status !== 429 || challengePage(response)) return response;
      const wait = retryAfterMs(response.retryAfter) ?? rateLimit.defaultWaitMs;
      if (attempt >= rateLimit.maxRetries || wait > rateLimit.maxWaitMs) throw new CrawlPolicyError('SITE_RATE_LIMITED');
      await sleep(wait, undefined, { signal });
    }
  };
  const root = new URL(start);
  root.hash = '';
  let robotsUrl = new URL('/robots.txt', root.origin);
  let robots = await fetchRespectingRateLimit(robotsUrl);
  for (let redirects = 0; robots.location && robots.status >= 300 && robots.status < 400 && redirects < 4; redirects++) {
    const next = targetOnOrigin(robots.location, robotsUrl, root.origin);
    if (!next) throw new CrawlPolicyError('ROBOTS_UNAVAILABLE');
    robotsUrl = next;
    robots = await fetchRespectingRateLimit(next);
  }
  if (challengePage(robots)) throw new CrawlPolicyError('BOT_CHALLENGE');
  if (robots.status >= 300 && ![404, 410].includes(robots.status)) throw new CrawlPolicyError('ROBOTS_UNAVAILABLE');
  const rules = robots.status < 300 ? robots.body : '';
  const seen = new Set([root.href]);
  const pending = [root];
  const pages: CrawlPage[] = [];
  // The start page and the addresses its redirects lead to: a 401 there means the target itself is protected.
  const primary = new Set([root.href]);
  const protectedBranches: string[] = [];
  let requests = 0;
  while (pending.length && requests < maxPages) {
    signal.throwIfAborted();
    const url = pending.shift()!;
    // Never ask again inside a branch that already answered 401.
    if (protectedBranches.some((branch) => inBranch(url, branch))) continue;
    if (!robotsPermit(rules, url)) {
      if (requests === 0) throw new CrawlPolicyError('ROBOTS_DENIED');
      continue;
    }
    requests++;
    const response = await fetchRespectingRateLimit(url);
    if (challengePage(response)) throw new CrawlPolicyError('BOT_CHALLENGE');
    if (response.status === 403) throw new CrawlPolicyError('SITE_ACCESS_DENIED');
    if (response.status === 401) {
      if (primary.has(url.href)) throw new CrawlPolicyError('AUTHORIZATION_REQUIRED');
      protectedBranches.push(url.pathname);
      options.onProtectedPage?.(url);
      if (protectedBranches.length >= MAX_PROTECTED_PAGES) break;
      continue;
    }
    const candidates = [];
    if (response.status >= 300 && response.status < 400 && response.location) {
      candidates.push(response.location);
      const next = primary.has(url.href) ? targetOnOrigin(response.location, url, root.origin) : null;
      if (next) primary.add(next.href);
    }
    if (response.status >= 200 && response.status < 300 && (!response.contentType || response.contentType.startsWith('text/html'))) {
      const document = load(response.body);
      pages.push({ url: url.href, title: document('title').first().text().trim().slice(0, 500), status: response.status });
      for (const anchor of document('a[href]').slice(0, 200)) candidates.push(document(anchor).attr('href')!);
    }
    for (const candidate of candidates) {
      const link = targetOnOrigin(candidate, url, root.origin);
      if (!link || seen.has(link.href) || seen.size >= maxPages * 5) continue;
      seen.add(link.href);
      pending.push(link);
    }
  }
  return pages;
}
