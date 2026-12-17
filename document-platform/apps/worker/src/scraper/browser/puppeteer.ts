import type { Browser, BrowserContext, CDPSession, Frame, HTTPRequest, Page } from 'puppeteer';
import { REMOVED_DEFAULT_SWITCHES } from './launch-options';
import type {
  BrowserContextConfig, BrowserContextHandle, BrowserFrame, BrowserLaunchConfig, BrowserPage, BrowserProvider, BrowserSession,
  InterceptedRequest, RequestHandler,
} from './contract';

class PuppeteerFrame implements BrowserFrame {
  constructor(private readonly frame: Frame) {}
  url() { return this.frame.url(); }
  evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R> {
    // The generic parameter types differ per library; the functions are ours and serialisable.
    return this.frame.evaluate(fn as never, arg as never) as Promise<R>;
  }
  childFrames(): BrowserFrame[] { return this.frame.childFrames().map((child) => new PuppeteerFrame(child)); }
  async markOwnerElement(id: string): Promise<boolean> {
    if (!this.frame.parentFrame()) return false;
    const owner = await this.frame.frameElement();
    if (!owner) return false;
    try {
      await owner.evaluate((element, value) => element.setAttribute('data-scraper-frame-id', value), id);
      return true;
    } finally {
      await owner.dispose();
    }
  }
}

class PuppeteerPage implements BrowserPage {
  private readonly downloadListeners: Array<() => void>;
  constructor(private readonly page: Page, private readonly cdp: CDPSession, downloads: Array<() => void>) {
    this.downloadListeners = downloads;
  }

  async setRequestHandler(handler: RequestHandler) {
    await this.page.setRequestInterception(true);
    this.page.on('request', (request: HTTPRequest) => {
      const intercepted: InterceptedRequest = {
        url: request.url(), method: request.method(), resourceType: request.resourceType().toLowerCase(),
        isNavigation: request.isNavigationRequest(), isMainFrame: request.frame() === this.page.mainFrame(),
        fulfill: ({ status, headers, body }) => request.respond({ status, headers, body }),
        abort: () => request.abort('blockedbyclient'),
      };
      void handler(intercepted).catch(() => request.abort('blockedbyclient').catch(() => undefined));
    });
  }

  async goto(url: string, timeoutMs: number) {
    const response = await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    return { status: response ? response.status() : null };
  }

  url() { return this.page.url(); }
  mainFrame(): BrowserFrame { return new PuppeteerFrame(this.page.mainFrame()); }
  async click(selector: string, timeoutMs: number) {
    await this.page.waitForSelector(selector, { visible: true, timeout: timeoutMs });
    await this.page.click(selector);
  }
  async selectOption(selector: string, value: string, timeoutMs: number) {
    await this.page.waitForSelector(selector, { timeout: timeoutMs });
    await this.page.select(selector, value);
  }
  async screenshot() { return Buffer.from(await this.page.screenshot({ type: 'png', fullPage: false })); }
  onPopup(callback: () => void) {
    this.page.on('popup', (popup) => { callback(); void popup?.close().catch(() => undefined); });
  }
  onDownload(callback: () => void) { this.downloadListeners.push(callback); }
  onWebSocket(callback: () => void) { this.cdp.on('Network.webSocketCreated', () => callback()); }
  onCrash(callback: () => void) { this.page.on('error', callback); }
  async close() {
    await this.cdp.detach().catch(() => undefined);
    await this.page.close();
  }
}

class PuppeteerContext implements BrowserContextHandle {
  constructor(private readonly context: BrowserContext, private readonly config: BrowserContextConfig,
    private readonly downloads: CDPSession, private readonly downloadListeners: Array<() => void>) {}
  async newPage(): Promise<BrowserPage> {
    const page = await this.context.newPage();
    await page.setViewport(this.config.viewport);
    await page.setUserAgent(this.config.userAgent);
    await page.setJavaScriptEnabled(this.config.javaScriptEnabled);
    await page.setBypassServiceWorker(true);
    await page.setExtraHTTPHeaders({ 'accept-language': this.config.locale });
    const cdp = await page.createCDPSession();
    await cdp.send('Network.enable');
    return new PuppeteerPage(page, cdp, this.downloadListeners);
  }
  async close() {
    await this.downloads.detach().catch(() => undefined);
    await this.context.close();
  }
}

class PuppeteerSession implements BrowserSession {
  readonly providerId = 'puppeteer-chromium' as const;
  constructor(private readonly browser: Browser) {}
  version() { return this.browser.version(); }
  connected() { return this.browser.connected; }
  pid() { return this.browser.process()?.pid; }
  async newContext(config: BrowserContextConfig): Promise<BrowserContextHandle> {
    const context = await this.browser.createBrowserContext({ downloadBehavior: { policy: 'deny' } });
    // Downloads are denied for this context; the browser-level session only reports attempts.
    const downloads = await this.browser.target().createCDPSession();
    const listeners: Array<() => void> = [];
    await downloads.send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: context.id, eventsEnabled: true });
    downloads.on('Browser.downloadWillBegin', () => { for (const listener of listeners) listener(); });
    return new PuppeteerContext(context, config, downloads, listeners);
  }
  onDisconnected(callback: () => void) { this.browser.on('disconnected', callback); }
  async close() { await this.browser.close(); }
  kill() { this.browser.process()?.kill('SIGKILL'); }
}

export const puppeteerProvider: BrowserProvider = {
  id: 'puppeteer-chromium',
  async launch(config: BrowserLaunchConfig): Promise<BrowserSession> {
    const puppeteer = await import('puppeteer');
    const browser = await puppeteer.launch({
      executablePath: config.executablePath, headless: config.headless, args: config.args, timeout: config.launchTimeoutMs,
      ignoreDefaultArgs: REMOVED_DEFAULT_SWITCHES,
      pipe: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    return new PuppeteerSession(browser);
  },
};
