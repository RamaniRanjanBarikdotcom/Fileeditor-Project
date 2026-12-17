import { existsSync } from 'node:fs';
import { crawlerName } from '../crawl';
import type { BrowserContextConfig, BrowserLaunchConfig } from './contract';

/**
 * Chromium switches for every scraper browser. The sandbox stays on: there is no
 * --no-sandbox here, and launch() refuses it (SD-021). The deployment provides the
 * namespaces the sandbox needs through a dedicated seccomp profile
 * (security/seccomp-chromium.json) instead of extra capabilities.
 *
 * The proxy switches are a second barrier behind request interception: anything the
 * interception does not see (WebSockets in Puppeteer, for example) is sent to a proxy
 * address where nothing listens, loopback included. The container's network is the
 * third barrier: the browser service has no route except to the egress.
 */
export const CHROMIUM_ARGS: readonly string[] = [
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-domain-reliability',
  '--disable-extensions',
  '--disable-sync',
  '--disable-breakpad',
  '--disable-quic',
  '--no-first-run',
  '--no-default-browser-check',
  '--no-pings',
  '--mute-audio',
  '--metrics-recording-only',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--proxy-server=http://127.0.0.1:1',
  '--proxy-bypass-list=<-loopback>',
  '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions',
];

/**
 * Switches Playwright and Puppeteer add by default that the scraper browser must not have.
 * Without --disable-popup-blocking, Chromium's own blocker refuses window.open() without a
 * user gesture; a popup that still opens (from a click) is counted and closed.
 */
export const REMOVED_DEFAULT_SWITCHES: string[] = ['--disable-popup-blocking'];

const FORBIDDEN_SWITCHES = /^--(?:no-sandbox|disable-popup-blocking|disable-setuid-sandbox|remote-debugging-port|remote-debugging-address|disable-web-security|allow-running-insecure-content|user-data-dir)\b/;

export class BrowserConfigurationError extends Error {}

/** Refuses switches that would weaken the sandbox, expose a debugging port or share a profile. */
export function assertSafeArgs(args: readonly string[]): void {
  const bad = args.find((arg) => FORBIDDEN_SWITCHES.test(arg));
  if (bad) throw new BrowserConfigurationError(`The browser switch ${bad.split('=')[0]} is not allowed.`);
}

/**
 * Headed (visible) browsers are a local development aid only: never in production,
 * and only when explicitly requested with SCRAPER_BROWSER_HEADED=1.
 */
export function headedAllowed(env: NodeJS.ProcessEnv): boolean {
  return env.SCRAPER_BROWSER_HEADED === '1' && env.NODE_ENV !== 'production';
}

const CANDIDATES = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

/** SCRAPER_BROWSER_EXECUTABLE, then PUPPETEER_EXECUTABLE_PATH, then known system locations. */
export function resolveChromium(env: NodeJS.ProcessEnv): string | undefined {
  for (const candidate of [env.SCRAPER_BROWSER_EXECUTABLE, env.PUPPETEER_EXECUTABLE_PATH, ...CANDIDATES]) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function launchConfig(env: NodeJS.ProcessEnv, executablePath: string): BrowserLaunchConfig {
  const args = [...CHROMIUM_ARGS];
  assertSafeArgs(args);
  return { executablePath, headless: !headedAllowed(env), args, launchTimeoutMs: 20_000 };
}

export const DEFAULT_CONTEXT: BrowserContextConfig = {
  viewport: { width: 1280, height: 800 },
  locale: 'en-US',
  userAgent: `${crawlerName}/1.0 (headless Chromium)`,
  javaScriptEnabled: true,
};
