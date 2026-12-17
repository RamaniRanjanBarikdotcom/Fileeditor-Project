#!/usr/bin/env node
// Phase 03 benchmark (docs/scraper/BENCHMARKS.md): accuracy and time of static, automatic and
// browser acquisition over local fixtures with known values. Not a test: it prints a table.
//   node apps/worker/test/bench/scraper-browser-benchmark.cjs [playwright|puppeteer] [runs]
// Needs Chromium (SCRAPER_BROWSER_EXECUTABLE, PUPPETEER_EXECUTABLE_PATH or a system Chrome).
const { randomUUID } = require('node:crypto');
const { DEFAULT_ACCESS_POLICY, EngineRegistry, executePlan, planExtraction } = require('@docconv/scraper-core');
const { HtmlDomEngine, StructuredDataEngine } = require('@docconv/scraper-engines');
const { HttpAcquisitionEngine } = require('../../dist/scraper/http-engine');
const { BrowserAcquisitionEngine } = require('../../dist/scraper/browser-engine');
const { CrawlPolicyError } = require('../../dist/scraper/crawl');
const { renderPage } = require('../../dist/scraper/browser/render');
const { resolveChromium } = require('../../dist/scraper/browser/launch-options');
const { PROVIDERS, syntheticEgress, manager } = require('../browser-harness.cjs');

const providerName = process.argv[2] ?? 'playwright';
const runs = Number(process.argv[3] ?? 3);
const provider = PROVIDERS.find((candidate) => candidate.id.startsWith(providerName));
const page = (body) => ({ contentType: 'text/html', body: `<!doctype html><html><head><title>Fixture</title></head><body>${body}</body></html>` });
const later = (html, ms = 150) => `<div id="app"></div><script>setTimeout(function () { document.getElementById('app').innerHTML = ${JSON.stringify(html)}; }, ${ms});</script>`;

/** Known values per fixture: name and price, as a reader sees them. */
const FIXTURES = [
  { id: 'spa-timeout', kind: 'dynamic', url: 'https://bench.example/spa1', truth: { name: 'Kettle', price: '$19.99' },
    page: page(later('<h1 class="name">Kettle</h1><span class="price">$19.99</span>')) },
  { id: 'spa-fetch', kind: 'dynamic', url: 'https://bench.example/spa2', truth: { name: 'Teapot', price: '$24.00' },
    page: page(`<div id="app"><div class="skeleton">Loading…</div></div><script>fetch('/api/2.json').then((r) => r.json()).then((d) => {
      document.getElementById('app').innerHTML = '<h1 class="name">' + d.name + '</h1><span class="price">' + d.price + '</span>'; });</script>`),
    extra: { 'https://bench.example/api/2.json': { contentType: 'application/json', body: '{"name":"Teapot","price":"$24.00"}' } } },
  { id: 'spa-script-src', kind: 'dynamic', url: 'https://bench.example/spa3', truth: { name: 'Mug', price: '$8.50' },
    page: page('<div id="root"></div><script src="/app3.js"></script>'),
    extra: { 'https://bench.example/app3.js': { contentType: 'application/javascript',
      body: 'document.getElementById("root").innerHTML = \'<h1 class="name">Mug</h1><span class="price">$8.50</span>\';' } } },
  { id: 'spa-slow', kind: 'dynamic', url: 'https://bench.example/spa4', truth: { name: 'Grinder', price: '$45.00' },
    page: page(later('<h1 class="name">Grinder</h1><span class="price">$45.00</span>', 900)) },
  { id: 'spa-shadow', kind: 'dynamic', url: 'https://bench.example/spa5', truth: { name: 'Scale', price: '$30.00' },
    page: page(`<h1 class="name">Scale</h1><div id="host"></div><div id="app"></div><script>document.getElementById('host').attachShadow({ mode: 'open' })
      .innerHTML = '<span class="price">$30.00</span>';</script>`) },
  ...['Spoon', 'Fork', 'Knife', 'Plate', 'Bowl'].map((name, index) => ({
    id: `static-${index + 1}`, kind: 'static', url: `https://bench.example/s${index + 1}`, truth: { name, price: `$${index + 2}.00` },
    page: page(`<h1 class="name">${name}</h1><p>Plain product page.</p><span class="price">$${index + 2}.00</span>`),
  })),
];
const SCHEMA = { id: 'bench', version: 1, fields: [
  { key: 'name', type: 'text', required: true, source: { kind: 'css', selector: '.name' } },
  { key: 'price', type: 'text', required: true, source: { kind: 'css', selector: '.price' } },
] };
const policy = { ...DEFAULT_ACCESS_POLICY, policyVersion: 'v1', acceptedVersion: 'v1' };
const budget = { maxPages: 1, maxRequests: 40, maxRedirects: 10, maxDurationMs: 90_000, maxResponseBytes: 2 * 1024 * 1024, maxConcurrency: 1, perHostDelayMs: 0 };

const median = (values) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0; };

(async () => {
  const executable = resolveChromium(process.env);
  if (!executable || !provider) throw new Error('Chromium and a provider (playwright or puppeteer) are required.');
  const pages = Object.assign({}, ...FIXTURES.map((fixture) => ({ [fixture.url]: fixture.page, ...fixture.extra })));
  const { egress } = syntheticEgress(pages);
  const browsers = manager(provider, executable);
  await browsers.start();
  let renders = 0;
  const registry = new EngineRegistry()
    .register(new HttpAcquisitionEngine({ configured: true, probe: async () => true, fetchPage: async (url, signal, { maxBytes }) => {
      const result = await egress(url.href, maxBytes, signal);
      if (result.error) throw new CrawlPolicyError(result.error);
      return result.page;
    } }))
    .register(new BrowserAcquisitionEngine({ configured: true, probe: async () => true, reserve: async () => {},
      render: async (task, signal) => { renders++; return renderPage(browsers, egress, task, signal, { headless: true, providerId: provider.id }); } }))
    .register(new HtmlDomEngine()).register(new StructuredDataEngine());

  const rows = [];
  for (const mode of ['static', 'auto', 'browser']) {
    let correct = 0;
    let total = 0;
    const times = { dynamic: [], static: [] };
    const before = renders;
    for (let run = 0; run < runs; run++) {
      for (const fixture of FIXTURES) {
        const job = { orgId: 'bench', roles: [], jobId: randomUUID(), correlationId: randomUUID(), requestedAt: new Date().toISOString() };
        const started = performance.now();
        const plan = await planExtraction({ contractVersion: 1, mode: 'extract', targets: [{ kind: 'url', url: fixture.url }], schema: SCHEMA,
          ...(mode !== 'auto' && { acquisition: mode }) }, { registry, job, policy, adminBudget: budget });
        const result = await executePlan(plan, registry, job, policy, new AbortController().signal);
        times[fixture.kind].push(performance.now() - started);
        for (const [key, expected] of Object.entries(fixture.truth)) {
          total++;
          const found = result.records.find((record) => record.group === 'custom' && record.fields[key]?.status === 'observed');
          if (found && String(found.fields[key].value) === expected) correct++;
        }
      }
    }
    rows.push({ mode, accuracy: `${correct}/${total} (${Math.round((100 * correct) / total)}%)`,
      rendersPerPass: (renders - before) / runs, dynamicMedianMs: Math.round(median(times.dynamic)), staticMedianMs: Math.round(median(times.static)) });
  }
  await browsers.shutdown();
  process.stdout.write(`provider ${provider.id}, ${runs} runs, ${FIXTURES.length} fixtures (5 dynamic, 5 static), Chromium ${browsers.health().version ?? ''}\n`);
  console.table(rows);
})().catch((error) => { process.stderr.write(`${error.stack ?? error}\n`); process.exit(1); });
