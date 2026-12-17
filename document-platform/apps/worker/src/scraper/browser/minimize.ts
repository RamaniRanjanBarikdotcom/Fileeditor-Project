import { isSensitiveKey, loadDocument, parseJsonSafely, redactSensitive, unwrapScriptJson } from '@docconv/scraper-engines';

/**
 * Minimizes a rendered snapshot before it becomes an artifact (stored for the retention
 * period, read by every extractor). What it removes is listed in docs/scraper/SECURITY-BROWSER.md
 * with its limits: this is redaction of known shapes, not secret detection.
 *
 * - executable scripts (their code is not page content) and style elements;
 * - in JSON data blocks, values under sensitive-looking keys (token, session, csrf, ...);
 *   a block that does not parse is emptied;
 * - values of password and hidden inputs, the content of CSRF and token meta tags, and
 *   attributes whose names look like credentials (data-csrf-token, data-session, ...).
 */
export interface MinimizeReport { removedScripts: number; redactedJsonBlocks: number; clearedValues: number }

const JSON_TYPES = /^(?:application\/(?:ld\+)?json|application\/[\w.+-]*\+json)$/i;
const SCRIPT_TYPES = /^(?:|text\/javascript|application\/javascript|module)$/i;
const LIMITS = { maxHtmlChars: 8_000_000, maxNodes: 250_000 };
const JSON_LIMITS = { maxJsonChars: 2_000_000, maxJsonDepth: 64 };
/** The same whole-script JSON assignment the structured-data reader accepts (embedded.ts). */
const ASSIGNMENT = /^\s*(?:window|self|globalThis)\.([A-Za-z_$][\w$]{0,63})\s*=\s*([\s\S]+?)\s*;?\s*$/;

/** JSON as a script body: `<` escaped so the block can never close its own script element. */
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

/** `window.X = {…}` or `window.X = JSON.parse("…")` as data with sensitive keys redacted, or null. */
function redactedAssignment(body: string): string | null {
  const match = ASSIGNMENT.exec(body);
  if (!match) return null;
  let literal = match[2]!;
  const wrapped = /^JSON\.parse\(\s*("(?:[^"\\]|\\.)*")\s*\)$/.exec(literal);
  try {
    if (wrapped) literal = JSON.parse(wrapped[1]!) as string;
    if (!/^[{[]/.test(literal.trim())) return null;
    return `window.${match[1]} = ${scriptJson(redactSensitive(parseJsonSafely(literal, JSON_LIMITS)))};`;
  } catch {
    return null;
  }
}

export function minimizeRenderedHtml(html: string, pageUrl: string): { html: string; report: MinimizeReport } {
  return minimize(html, pageUrl, false);
}

/**
 * The stored copy of a page as the server sent it (static acquisition). Extraction has
 * already read the full page in memory; this keeps what evidence points at and nothing
 * executable. Nothing is removed, so every evidence locator (CSS paths, script positions)
 * resolves in the stored copy as it did in the source: executable scripts and styles are
 * emptied (and lose src, nonce and integrity), JSON data blocks and JSON-literal state
 * assignments are kept with sensitive keys redacted, and the same values are cleared as
 * in a rendered snapshot.
 */
export function minimizeStoredHtml(html: string, pageUrl: string): { html: string; report: MinimizeReport } {
  return minimize(html, pageUrl, true);
}

function minimize(html: string, pageUrl: string, inPlace: boolean): { html: string; report: MinimizeReport } {
  const { $ } = loadDocument(html, pageUrl, LIMITS);
  const report: MinimizeReport = { removedScripts: 0, redactedJsonBlocks: 0, clearedValues: 0 };
  $('script').each((_index: number, element: object) => {
    const node = $(element as never);
    const type = (node.attr('type') ?? '').trim();
    if (!JSON_TYPES.test(type)) {
      const assignment = inPlace && SCRIPT_TYPES.test(type) && node.attr('src') === undefined ? redactedAssignment(node.text()) : null;
      if (assignment !== null) {
        node.text(assignment);
        report.redactedJsonBlocks++;
        return;
      }
      if (inPlace) {
        node.text('');
        for (const name of ['src', 'nonce', 'integrity']) node.removeAttr(name);
      } else {
        node.remove();
      }
      report.removedScripts++;
      return;
    }
    let text = '';
    try {
      text = scriptJson(redactSensitive(parseJsonSafely(unwrapScriptJson(node.text()), JSON_LIMITS)));
    } catch {
      text = '';
    }
    node.text(text);
    report.redactedJsonBlocks++;
  });
  if (inPlace) $('style').text('');
  else $('style').remove();
  $('input[type="password" i], input[type="hidden" i]').each((_index: number, element: object) => {
    if ($(element as never).attr('value') !== undefined) {
      $(element as never).attr('value', '');
      report.clearedValues++;
    }
  });
  $('meta').each((_index: number, element: object) => {
    const name = `${$(element as never).attr('name') ?? ''} ${$(element as never).attr('property') ?? ''} ${$(element as never).attr('http-equiv') ?? ''}`;
    if (isSensitiveKey(name) && $(element as never).attr('content') !== undefined) {
      $(element as never).attr('content', '');
      report.clearedValues++;
    }
  });
  $('*').each((_index: number, element: object) => {
    const attributes = (element as { attribs?: Record<string, string> }).attribs ?? {};
    for (const name of Object.keys(attributes)) {
      // Event handlers never reach here (the snapshot drops them); this catches any that did.
      if (/^on/i.test(name)) {
        $(element as never).removeAttr(name);
        continue;
      }
      if (name.startsWith('data-') && isSensitiveKey(name.slice(5))) {
        $(element as never).attr(name, '');
        report.clearedValues++;
      }
    }
  });
  return { html: $.html(), report };
}
