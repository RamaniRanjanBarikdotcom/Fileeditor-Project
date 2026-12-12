import { load } from 'cheerio';
import { setTimeout as sleep } from 'node:timers/promises';

export const crawlerName = 'AppToolkitLabCrawler';
export const responseLimitBytes = 512 * 1024;
export type CrawlResponse = { status: number; body: string; location?: string; contentType?: string; challenge?: boolean };
export type CrawlPage = { url: string; title: string; status: number };
type FetchPage = (url: URL, signal: AbortSignal) => Promise<CrawlResponse>;
type DomainRedis = {
  set(key: string, value: string, mode: 'PX', expires: number, condition: 'NX'): Promise<string | null>;
  pttl(key: string): Promise<number>;
};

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

function challengePage(response: CrawlResponse) {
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

export async function crawl(start: string, maxPages: number, fetchPage: FetchPage, signal: AbortSignal): Promise<CrawlPage[]> {
  const root = new URL(start);
  root.hash = '';
  let robotsUrl = new URL('/robots.txt', root.origin);
  let robots = await fetchPage(robotsUrl, signal);
  for (let redirects = 0; robots.location && robots.status >= 300 && robots.status < 400 && redirects < 4; redirects++) {
    const next = targetOnOrigin(robots.location, robotsUrl, root.origin);
    if (!next) throw new CrawlPolicyError('ROBOTS_UNAVAILABLE');
    robotsUrl = next;
    robots = await fetchPage(next, signal);
  }
  if (challengePage(robots)) throw new CrawlPolicyError('BOT_CHALLENGE');
  if (robots.status >= 300 && ![404, 410].includes(robots.status)) throw new CrawlPolicyError('ROBOTS_UNAVAILABLE');
  const rules = robots.status < 300 ? robots.body : '';
  const seen = new Set([root.href]);
  const pending = [root];
  const pages: CrawlPage[] = [];
  let requests = 0;
  while (pending.length && requests < maxPages) {
    signal.throwIfAborted();
    const url = pending.shift()!;
    if (!robotsPermit(rules, url)) {
      if (requests === 0) throw new CrawlPolicyError('ROBOTS_DENIED');
      continue;
    }
    requests++;
    const response = await fetchPage(url, signal);
    if (challengePage(response)) throw new CrawlPolicyError('BOT_CHALLENGE');
    if (response.status === 403 || response.status === 429) throw new CrawlPolicyError('SITE_ACCESS_DENIED');
    const candidates = [];
    if (response.status >= 300 && response.status < 400 && response.location) candidates.push(response.location);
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
