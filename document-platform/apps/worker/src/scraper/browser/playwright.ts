import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import type { Browser, BrowserContext, Frame, Page, Route } from 'playwright-core';
import { REMOVED_DEFAULT_SWITCHES } from './launch-options';
import type {
  BrowserContextConfig, BrowserContextHandle, BrowserFrame, BrowserLaunchConfig, BrowserPage, BrowserProvider, BrowserSession,
  InterceptedRequest, RequestHandler,
} from './contract';

/** Child processes of this process whose command is a Chromium build (used for a hard kill). */
export function chromiumChildPids(parent = process.pid): Set<number> {
  const pids = new Set<number>();
  try {
    if (process.platform === 'linux') {
      for (const entry of readdirSync('/proc')) {
        if (!/^\d+$/.test(entry)) continue;
        const stat = readFileSync(`/proc/${entry}/stat`, 'utf8');
        const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        const name = stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')'));
        if (Number(fields[1]) === parent && /chrom/i.test(name)) pids.add(Number(entry));
      }
    } else {
      // macOS and other development hosts: no /proc.
      for (const line of execFileSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8', timeout: 5_000 }).split('\n')) {
        const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
        if (match && Number(match[2]) === parent && /chrom/i.test(match[3] ?? "")) pids.add(Number(match[1]));
      }
    }
  } catch {
    // No pid: kill() falls back to closing the connection.
  }
  return pids;
}

class PlaywrightFrame implements BrowserFrame {
  constructor(private readonly frame: Frame) {}
  url() { return this.frame.url(); }
  evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R> {
    // The generic parameter types differ per library; the functions are ours and serialisable.
    return this.frame.evaluate(fn as never, arg as never) as Promise<R>;
  }
  childFrames(): BrowserFrame[] { return this.frame.childFrames().map((child) => new PlaywrightFrame(child)); }
  async markOwnerElement(id: string): Promise<boolean> {
    if (!this.frame.parentFrame()) return false;
    const owner = await this.frame.frameElement();
    try {
      await owner.evaluate((element, value) => (element as Element).setAttribute('data-scraper-frame-id', value), id);
      return true;
    } finally {
      await owner.dispose();
    }
  }
}

class PlaywrightPage implements BrowserPage {
  constructor(private readonly page: Page, private readonly context: BrowserContext, private readonly owner: PlaywrightContext) {}

  async setRequestHandler(handler: RequestHandler) {
    // Context-wide, so requests from popups and workers of this task are routed too.
    await this.context.route(() => true, async (route: Route) => {
      const request = route.request();
      let isMainFrame = false;
      try {
        isMainFrame = request.frame() === this.page.mainFrame();
      } catch {
        isMainFrame = false;
      }
      const intercepted: InterceptedRequest = {
        url: request.url(), method: request.method(), resourceType: request.resourceType().toLowerCase(),
        isNavigation: request.isNavigationRequest(), isMainFrame,
        fulfill: ({ status, headers, body }) => route.fulfill({ status, headers, body }),
        abort: () => route.abort('blockedbyclient'),
      };
      await handler(intercepted);
    });
  }

  async goto(url: string, timeoutMs: number) {
    const response = await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    return { status: response ? response.status() : null };
  }

  url() { return this.page.url(); }
  mainFrame(): BrowserFrame { return new PlaywrightFrame(this.page.mainFrame()); }
  async click(selector: string, timeoutMs: number) { await this.page.click(selector, { timeout: timeoutMs }); }
  async selectOption(selector: string, value: string, timeoutMs: number) {
    await this.page.selectOption(selector, value, { timeout: timeoutMs });
  }
  async screenshot() { return this.page.screenshot({ type: 'png', fullPage: false, timeout: 10_000, animations: 'disabled' }); }
  onPopup(callback: () => void) { this.context.on('page', (opened) => { if (opened !== this.page) { callback(); void opened.close().catch(() => undefined); } }); }
  onDownload(callback: () => void) { this.page.on('download', (download) => { callback(); void download.cancel().catch(() => undefined); }); }
  onWebSocket(callback: () => void) { this.owner.webSocketListeners.push(callback); }
  onCrash(callback: () => void) { this.page.on('crash', callback); }
  async close() { await this.page.close(); }
}

class PlaywrightContext implements BrowserContextHandle {
  readonly webSocketListeners: Array<() => void> = [];
  constructor(private readonly context: BrowserContext) {}
  async newPage(): Promise<BrowserPage> {
    const page = await this.context.newPage();
    return new PlaywrightPage(page, this.context, this);
  }
  async close() { await this.context.close(); }
  /** Every WebSocket is closed before it connects (it never reaches the network). */
  async blockWebSockets() {
    await this.context.routeWebSocket(() => true, (socket) => {
      for (const listener of this.webSocketListeners) listener();
      void socket.close({ code: 1008, reason: 'WebSockets are not permitted.' });
    });
  }
}

class PlaywrightSession implements BrowserSession {
  readonly providerId = 'playwright-chromium' as const;
  constructor(private readonly browser: Browser, private readonly browserPid: number | undefined) {}
  version() { return Promise.resolve(this.browser.version()); }
  connected() { return this.browser.isConnected(); }
  pid() { return this.browserPid; }
  async newContext(config: BrowserContextConfig): Promise<BrowserContextHandle> {
    const context = await this.browser.newContext({
      viewport: config.viewport, locale: config.locale, userAgent: config.userAgent, javaScriptEnabled: config.javaScriptEnabled,
      acceptDownloads: false, serviceWorkers: 'block', bypassCSP: false, ignoreHTTPSErrors: false, permissions: [],
      offline: false,
    });
    const handle = new PlaywrightContext(context);
    await handle.blockWebSockets();
    return handle;
  }
  onDisconnected(callback: () => void) { this.browser.on('disconnected', callback); }
  async close() { await this.browser.close(); }
  kill() {
    if (this.browserPid) {
      try {
        process.kill(this.browserPid, 'SIGKILL');
        return;
      } catch { /* already gone */ }
    }
    void this.browser.close().catch(() => undefined);
  }
}

export const playwrightProvider: BrowserProvider = {
  id: 'playwright-chromium',
  async launch(config: BrowserLaunchConfig): Promise<BrowserSession> {
    const { chromium } = await import('playwright-core');
    const before = chromiumChildPids();
    const browser = await chromium.launch({
      executablePath: config.executablePath, headless: config.headless, args: config.args, timeout: config.launchTimeoutMs,
      // Playwright adds --no-sandbox unless this is set: the sandbox stays on (SD-021).
      chromiumSandbox: true,
      ignoreDefaultArgs: REMOVED_DEFAULT_SWITCHES,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    });
    const started = [...chromiumChildPids()].filter((pid) => !before.has(pid));
    return new PlaywrightSession(browser, started.length === 1 ? started[0] : undefined);
  },
};
