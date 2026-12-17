// Shared harness for the real-Chromium browser tests (Phase 03).
//
// The browser never touches the network directly: every request goes through a
// BrowserEgress. Here that egress is a synthetic "internet" (a map of URLs) that
// refuses loopback, private and link-local hosts the way the real egress does, and
// records every URL it was asked for. A loopback "trap" server counts TCP
// connections; a page that reached it directly would prove the boundary broken.
//
// Chromium: SCRAPER_BROWSER_EXECUTABLE, PUPPETEER_EXECUTABLE_PATH or a system
// Chrome/Chromium. With WORKER_REQUIRE_NATIVE_TOOLS=1 (CI, worker image) a missing
// browser fails the tests instead of skipping them (SD-026).
const assert = require('node:assert/strict');
const http = require('node:http');
const { resolveChromium, launchConfig } = require('../dist/scraper/browser/launch-options');
const { BrowserManager } = require('../dist/scraper/browser/manager');
const { playwrightProvider } = require('../dist/scraper/browser/playwright');
const { puppeteerProvider } = require('../dist/scraper/browser/puppeteer');
const { DEFAULT_ACCESS_POLICY } = require('@docconv/scraper-core');

const PROVIDERS = [playwrightProvider, puppeteerProvider];

function requireBrowser(t) {
  const executable = resolveChromium(process.env);
  if (!executable) {
    if (process.env.WORKER_REQUIRE_NATIVE_TOOLS === '1') assert.fail('Chromium is required but was not found.');
    t.skip('Chromium is not installed (required in CI and the worker image).');
    return null;
  }
  return executable;
}

function isPrivateHost(hostname) {
  return /^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|localhost$|\[::1\]$|\[fd|\[fe80)/i.test(hostname)
    || /^172\.(?:1[6-9]|2\d|3[01])\./.test(hostname);
}

/**
 * A synthetic internet. `pages` maps absolute URLs to
 * { status?, contentType?, body?, location?, delayMs?, challenge? } or a function(url) returning one.
 * Unknown URLs get 404; private hosts are refused as UNSAFE_DESTINATION.
 */
function syntheticEgress(pages) {
  const calls = [];
  const egress = async (url, maxBytes, signal) => {
    calls.push(url);
    const parsed = new URL(url);
    if (isPrivateHost(parsed.hostname)) return { error: 'UNSAFE_DESTINATION' };
    let entry = pages[url] ?? pages[`${parsed.origin}${parsed.pathname}`];
    if (typeof entry === 'function') entry = entry(parsed);
    if (!entry && parsed.pathname === '/robots.txt') entry = { status: 404, body: '' };
    entry ??= { status: 404, contentType: 'text/html', body: '<p>missing</p>' };
    if (entry.delayMs) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, entry.delayMs);
        signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
      });
    }
    const body = Buffer.from(entry.body ?? '', 'utf8');
    if (body.length > maxBytes) return { error: 'RESPONSE_TOO_LARGE' };
    return { page: {
      status: entry.status ?? 200, bodyBase64: body.toString('base64'), byteLength: body.length,
      headers: entry.contentType ? { 'content-type': entry.contentType } : {},
      contentType: entry.contentType ?? (entry.location ? undefined : 'text/html; charset=utf-8'),
      ...(entry.location && { location: entry.location }), challenge: entry.challenge === true,
    } };
  };
  return { egress, calls };
}

async function trapServer(t) {
  const hits = [];
  const server = http.createServer((request, response) => { hits.push(request.url); response.end('internal secret'); });
  server.on('connection', () => hits.push('tcp'));
  server.on('upgrade', (request, socket) => { hits.push(`upgrade ${request.url}`); socket.destroy(); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return { port: server.address().port, hits };
}

function manager(provider, executable, overrides = {}) {
  return new BrowserManager({ provider, launch: launchConfig({}, executable), maxContexts: 2, maxWaiting: 4,
    recycleAfterTasks: 50, recycleAfterMs: 30 * 60_000, closeTimeoutMs: 5_000, ...overrides });
}

function task(url, overrides = {}) {
  return {
    url, orgId: 'org-a', taskId: `task-${Math.random().toString(36).slice(2)}`,
    policy: { ...DEFAULT_ACCESS_POLICY, policyVersion: 'v1', acceptedVersion: 'v1' },
    options: {}, limits: { timeoutMs: 30_000, maxRequests: 100, maxBytes: 8 * 1024 * 1024, maxRedirects: 10, maxResponseBytes: 2 * 1024 * 1024 },
    ...overrides,
  };
}

const meta = (provider) => ({ headless: true, providerId: provider.id });

module.exports = { PROVIDERS, requireBrowser, syntheticEgress, trapServer, manager, task, meta };
