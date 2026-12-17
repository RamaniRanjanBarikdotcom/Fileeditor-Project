/**
 * The browser contract shared by every browser engine (SD-010). Routing, readiness,
 * actions and snapshots are written against these interfaces only, so Playwright and
 * Puppeteer pass the same tests and neither leaks into the rest of the scraper.
 *
 * Nothing here accepts code from users: `evaluate` takes functions defined in this
 * package (serializer, readiness and action probes), never strings from a request.
 */

export type BrowserProviderId = 'playwright-chromium' | 'puppeteer-chromium';

export interface BrowserLaunchConfig {
  /** Chromium binary. The image uses /usr/bin/chromium; nothing is downloaded. */
  executablePath: string;
  /** Headed windows are for local inspection only (see headedAllowed). */
  headless: boolean;
  /** Extra Chromium switches (from launch-options.ts). */
  args: string[];
  launchTimeoutMs: number;
}

export interface BrowserContextConfig {
  viewport: { width: number; height: number };
  locale: string;
  userAgent: string;
  /** The page's own JavaScript runs; this switch exists for tests of the static path. */
  javaScriptEnabled: boolean;
}

/** One request the page makes. Every request is answered or aborted by the router. */
export interface InterceptedRequest {
  url: string;
  method: string;
  /** Provider resource type, normalised to lower case (document, script, xhr, fetch, image, ...). */
  resourceType: string;
  isNavigation: boolean;
  isMainFrame: boolean;
  fulfill(response: { status: number; headers: Record<string, string>; body: Buffer }): Promise<void>;
  abort(): Promise<void>;
}

export type RequestHandler = (request: InterceptedRequest) => Promise<void>;

export interface BrowserFrame {
  url(): string;
  evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
  childFrames(): BrowserFrame[];
  /** Sets data-scraper-frame-id on this frame's <iframe> element in its parent. False for the main frame. */
  markOwnerElement(id: string): Promise<boolean>;
}

export interface BrowserPage {
  /** Installs the handler for every request; must be called before the first navigation. */
  setRequestHandler(handler: RequestHandler): Promise<void>;
  /** Navigates and waits for DOMContentLoaded at most; never for network idle. */
  goto(url: string, timeoutMs: number): Promise<{ status: number | null }>;
  url(): string;
  mainFrame(): BrowserFrame;
  click(selector: string, timeoutMs: number): Promise<void>;
  selectOption(selector: string, value: string, timeoutMs: number): Promise<void>;
  screenshot(): Promise<Buffer>;
  /** Called with a short description when the page tries to open a popup (the popup is closed). */
  onPopup(callback: () => void): void;
  /** Called when a download starts (downloads are denied; this only records the attempt). */
  onDownload(callback: () => void): void;
  /** Called when the page opens a WebSocket (every WebSocket is refused). */
  onWebSocket(callback: () => void): void;
  /** Called when the renderer crashes. */
  onCrash(callback: () => void): void;
  close(): Promise<void>;
}

export interface BrowserContextHandle {
  newPage(): Promise<BrowserPage>;
  close(): Promise<void>;
}

export interface BrowserSession {
  readonly providerId: BrowserProviderId;
  /** Browser version string as reported by Chromium. */
  version(): Promise<string>;
  connected(): boolean;
  /** Process id of the browser, when the provider exposes it. */
  pid(): number | undefined;
  /** A fresh, isolated context: its own cookies, storage, cache and permissions. */
  newContext(config: BrowserContextConfig): Promise<BrowserContextHandle>;
  onDisconnected(callback: () => void): void;
  close(): Promise<void>;
  /** Hard stop (SIGKILL) when close does not finish in time. */
  kill(): void;
}

export interface BrowserProvider {
  readonly id: BrowserProviderId;
  launch(config: BrowserLaunchConfig): Promise<BrowserSession>;
}
