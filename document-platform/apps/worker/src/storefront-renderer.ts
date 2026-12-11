import type { HTTPRequest } from 'puppeteer';
import { safeRequest, validateHttpUrl, type BlockedAddressLogger } from '@docconv/url-security';

const MAX_RENDER_BYTES = 12 * 1024 * 1024;
const MAX_REQUESTS = 120;
const excludedHeaders = new Set(['connection', 'content-encoding', 'content-length', 'transfer-encoding']);

export async function routeStorefrontRequest(
  request: HTTPRequest,
  signal: AbortSignal,
  onBlocked: BlockedAddressLogger,
  reserveBytes: (bytes: number) => boolean,
): Promise<void> {
  try {
    const method = request.method();
    if (!['GET', 'HEAD'].includes(method) || ['image', 'media', 'font'].includes(request.resourceType())) {
      await request.abort();
      return;
    }
    const response = await safeRequest(request.url(), {
      followRedirects: false,
      timeoutMs: 10_000,
      maxBytes: 3 * 1024 * 1024,
      headers: request.headers(),
      method,
      signal,
      onBlocked,
    });
    if (!reserveBytes(response.body.length)) {
      await request.abort();
      return;
    }
    const headers = Object.fromEntries(Object.entries(response.headers)
      .filter(([name]) => !excludedHeaders.has(name) && !name.startsWith('alt-svc')));
    await request.respond({ status: response.status, headers, body: response.body });
  } catch {
    await request.abort().catch(() => undefined);
  }
}

export async function renderStorefront(
  url: string,
  signal: AbortSignal,
  onBlocked: BlockedAddressLogger,
): Promise<{ html: string; status?: number }> {
  validateHttpUrl(url, onBlocked);
  signal.throwIfAborted();
  const puppeteer = await import('puppeteer');
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    timeout: 10_000,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--disable-quic',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--proxy-server=http://127.0.0.1:1',
      '--proxy-bypass-list=<-loopback>',
    ],
  });
  const terminate = () => browser.process()?.kill('SIGKILL');
  signal.addEventListener('abort', terminate, { once: true });
  try {
    signal.throwIfAborted();
    const page = await browser.newPage();
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    let bytes = 0;
    let requests = 0;
    page.on('request', (request) => {
      if (++requests > MAX_REQUESTS || bytes >= MAX_RENDER_BYTES || request.redirectChain().length > 10) {
        void request.abort().catch(() => undefined);
        return;
      }
      void routeStorefrontRequest(request, signal, onBlocked, (size) => {
        bytes += size;
        return bytes <= MAX_RENDER_BYTES;
      });
    });
    const navigation = await page.goto(url, { waitUntil: 'networkidle2', timeout: 15_000 });
    const html = await page.content();
    if (Buffer.byteLength(html) > 3 * 1024 * 1024) {
      throw new Error('Rendered storefront exceeds the allowed size.');
    }
    return { html, status: navigation?.status() };
  } finally {
    signal.removeEventListener('abort', terminate);
    await browser.close().catch(() => terminate());
  }
}
