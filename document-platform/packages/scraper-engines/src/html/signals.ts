import type { RenderingSignal } from '@docconv/scraper-core';
import { elementText, type Element } from '../dom';
import type { HtmlContext } from './context';

const APP_ROOTS = '#root, #app, #__next, #__nuxt, #svelte, #ember-app, app-root, [data-reactroot], [ng-app], [data-server-rendered], [id="__gatsby"]';
const FRAMEWORK_MARKERS = 'script#__NEXT_DATA__, script#__NUXT_DATA__, script[id^="__APOLLO"], [data-reactroot], [ng-version], [data-v-app], script[src*="/_next/"], script[src*="/_nuxt/"]';

/**
 * What the static HTML says about whether a browser would see more. Only codes in
 * scraper-core's DYNAMIC_SIGNALS lead to a browser-rendering recommendation; the
 * rest are informational. No script is run to find out.
 */
export function renderingSignals(context: HtmlContext): RenderingSignal[] {
  const { $ } = context;
  const signals: RenderingSignal[] = [];
  const body = $('body').get(0) as Element | undefined;
  const text = body ? elementText(body) : '';
  const scripts = $('script').length;
  const hasRoot = $(APP_ROOTS).length > 0;
  const hasFramework = $(FRAMEWORK_MARKERS).length > 0;
  if (!text) signals.push({ code: 'EMPTY_BODY', detail: 'The page body has no text in the static HTML.' });
  if (hasRoot && text.length < 200) signals.push({ code: 'APP_SHELL', detail: 'The body is an application root with little or no server-rendered text.' });
  if (hasFramework && text.length < 500) {
    signals.push({ code: 'CLIENT_RENDERED_FRAMEWORK', detail: 'A client-side framework is present and little text is server-rendered.' });
  } else if (hasFramework) {
    signals.push({ code: 'FRAMEWORK_DETECTED', detail: 'A client-side framework is present, but the content is server-rendered.' });
  }
  const noscript = ($('noscript').toArray() as Element[]).map((element) => $(element).text()).join(' ');
  if (/enable javascript|javascript is (?:required|disabled|needed)|requires javascript|turn on javascript/i.test(noscript)) {
    signals.push({ code: 'NOSCRIPT_REQUIRED', detail: 'The page asks visitors to enable JavaScript.' });
  }
  const placeholders = $('[class*="skeleton"], [class*="spinner"], [class*="loading"], [aria-busy="true"]').length;
  if (placeholders && text.length < 500) signals.push({ code: 'LOADING_PLACEHOLDER', detail: 'Loading placeholders stand in for content.' });
  if (text && text.length < 200 && !signals.length) signals.push({ code: 'LOW_TEXT_CONTENT', detail: 'The page has very little text.' });
  if (scripts > 30) signals.push({ code: 'SCRIPT_HEAVY', detail: `${scripts} script elements were found (not run).` });
  return signals;
}
