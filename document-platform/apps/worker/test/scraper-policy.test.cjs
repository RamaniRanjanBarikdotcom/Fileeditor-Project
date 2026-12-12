const assert = require('node:assert/strict');
const test = require('node:test');
const { crawl, robotsPermit, reserveDomainSlot } = require('../dist/scraper/crawl');

const base = 'https://authorized.example';
const signal = () => AbortSignal.timeout(1500);

test('robots group selection, specific allow rules, wildcard and escaped paths', () => {
  const text = 'User-agent: *\nDisallow: /\nUser-agent: AppToolkitLabCrawler\nDisallow: /private\nAllow: /private/public$\nDisallow: /a*b\nDisallow: /%7Eowner\n';
  const allowed = (value) => robotsPermit(text, new URL(value, base));
  assert.ok(allowed('/public'));
  assert.ok(allowed('/private/public'));
  assert.equal(allowed('/private/public?query=x'), false);
  assert.equal(allowed('/private/forbidden'), false);
  assert.equal(allowed('/azb'), false);
  assert.equal(allowed('/~owner'), false);
  assert.ok(robotsPermit('User-agent: AppToolkitLabCrawler\nDisallow:\nUser-agent: *\nDisallow: /', new URL(base)));
});

test('crawl checks robots before contacts, respects the page cap, and excludes other origins', async () => {
  const seen = [];
  const pages = await crawl(base, 2, async (url) => {
    seen.push(url.pathname);
    if (url.pathname === '/robots.txt') return { status: 200, body: 'User-agent: *\nDisallow: /private' };
    return { status: 200, body: '<title>Page</title><a href="/private">P</a><a href="/two">2</a><a href="/three">3</a><a href="https://outside.example/">External</a>' };
  }, signal());
  assert.deepEqual(seen, ['/robots.txt', '/', '/two']);
  assert.equal(pages.length, 2);
  await assert.rejects(crawl(base + '/private', 2, async () => ({
    status: 200, body: 'User-agent: *\nDisallow: /private',
  }), signal()), { code: 'ROBOTS_DENIED' });
});

test('crawl stops a challenge page without visiting further links', async () => {
  const seen = [];
  await assert.rejects(crawl(base, 4, async (url) => {
    seen.push(url.pathname);
    if (url.pathname === '/robots.txt') return { status: 404, body: '' };
    return { status: 403, body: '<title>Just a moment...</title><div id="cf-chl-widget"></div><a href="/two">2</a>' };
  }, signal()), { code: 'BOT_CHALLENGE' });
  assert.deepEqual(seen, ['/robots.txt', '/']);
});

test('workers share a per-domain slot, including different ports', async () => {
  const keys = [];
  let locked = false;
  const redis = {
    async set(key) { keys.push(key); if (locked) return null; locked = true; return 'OK'; },
    async pttl() { locked = false; return 8; },
  };
  await Promise.all([
    reserveDomainSlot(redis, new URL(base), 10, signal()),
    reserveDomainSlot(redis, new URL(base + ':8443'), 10, signal()),
  ]);
  assert.equal(new Set(keys).size, 1);
  assert.equal(keys.length, 3);
});

test('exports keep formula-like titles literal in spreadsheets', () => {
  const { crawlExports } = require('../dist/scraper/worker');
  const rows = [{ url: base, title: '=2+2', status: 200 }];
  const exports = crawlExports(rows);
  assert.deepEqual(JSON.parse(exports[0].body), rows);
  assert.match(exports[1].body, /"'=2\+2"/);
  const xlsx = require('sheetjs-style').read(exports[2].body, { type: 'buffer' });
  assert.equal(xlsx.Sheets.Pages.B2.t, 's');
  assert.equal(xlsx.Sheets.Pages.B2.f, undefined);
});
