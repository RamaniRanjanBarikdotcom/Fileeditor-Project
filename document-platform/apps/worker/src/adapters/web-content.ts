import { load } from 'cheerio';
import { Readable } from 'stream';
import { safeRequest, type BlockedAddressLogger } from '@docconv/url-security';
import { PandocAdapter } from './pandoc';

export class WebContentAdapter {
  private readonly pandoc = new PandocAdapter();

  async convert(url: string, targetFormat: string, maxBytes: number, signal?: AbortSignal, onBlocked?: BlockedAddressLogger): Promise<Readable> {
    const page = await this.fetchHtml(url, maxBytes, signal, onBlocked);
    const sanitized = this.sanitizeForDocument(page.html);
    if (targetFormat === 'html') return Readable.from(Buffer.from(sanitized, 'utf8'));
    if (targetFormat === 'txt') {
      const text = sanitized
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/\s+/g, ' ')
        .trim();
      return Readable.from(Buffer.from(text, 'utf8'));
    }
    const document = targetFormat === 'docx'
      ? await localizeWebImages(sanitized, page.url, maxBytes, signal, onBlocked)
      : sanitized;
    return this.pandoc.convert(
      Readable.from(Buffer.from(document, 'utf8')),
      'html',
      targetFormat === 'markdown' ? 'gfm' : targetFormat,
      signal,
    );
  }

  async fetchHtml(initialUrl: string, maxBytes: number, signal?: AbortSignal, onBlocked?: BlockedAddressLogger) {
    const response = await safeRequest(initialUrl, {
      timeoutMs: Number(process.env.URL_FETCH_TIMEOUT_MS || 30_000),
      maxBytes,
      maxRedirects: Number(process.env.URL_MAX_REDIRECTS ?? 10),
      signal,
      onBlocked,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AppToolkitLab/1.0; +https://apptoolkitlab.com)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
    });
    if (response.status === 401 || response.status === 403) throw new Error(`Remote page denied access (${response.status})`);
    if (response.status === 404) throw new Error('Remote page was not found (404)');
    if (response.status === 429) throw new Error('Remote page rate limited the request (429)');
    if (response.status >= 500) throw new Error(`Remote website failed (${response.status})`);
    if (response.status < 200 || response.status >= 300) throw new Error(`Remote page returned HTTP ${response.status}`);
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('html') && !contentType.includes('xhtml')) {
      throw new Error(`URL content type '${contentType || 'unknown'}' is not a webpage`);
    }
    return { html: response.body.toString('utf8'), url: response.url };
  }

  private sanitizeForDocument(html: string): string {
    return html
      .replace(/<(script|noscript|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, '$1="#"');
  }
}

/** Resolve relative resources in captured pages when Chromium renders an uploaded HTML file. */
export function withPageBase(html: string, url: string): string {
  const document = load(html);
  document('base').remove();
  document('head').prepend(document('<base>').attr('href', url));
  return document.html();
}

const supportedImageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const inlineImage = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i;

export async function localizeWebImages(
  html: string,
  base: string,
  maxBytes: number,
  signal?: AbortSignal,
  onBlocked?: BlockedAddressLogger,
): Promise<string> {
  const document = load(html);
  let remaining = Math.min(maxBytes, 8 * 1024 * 1024);
  let downloads = 0;
  const localized = new Map<string, string>();
  for (const image of document('img').toArray()) {
    signal?.throwIfAborted();
    const node = document(image);
    const source = node.attr('src')?.trim();
    node.removeAttr('srcset');
    node.removeAttr('src');
    if (!source || remaining < 1) continue;
    if (inlineImage.test(source)) {
      if (source.length <= remaining) {
        remaining -= source.length;
        node.attr('src', source);
      }
      continue;
    }
    try {
      const url = new URL(source, base);
      const cached = localized.get(url.href);
      if (cached) {
        if (cached.length <= remaining) {
          remaining -= cached.length;
          node.attr('src', cached);
        }
        continue;
      }
      if (++downloads > 24) continue;
      const response = await safeRequest(url, {
        signal,
        onBlocked,
        timeoutMs: 4_000,
        maxBytes: Math.min(2 * 1024 * 1024, remaining),
      });
      const mime = String(response.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
      if (response.status < 200 || response.status >= 300 || !mime || !supportedImageTypes.has(mime)) continue;
      const encoded = `data:${mime};base64,${response.body.toString('base64')}`;
      if (encoded.length > remaining) continue;
      remaining -= encoded.length;
      localized.set(url.href, encoded);
      node.attr('src', encoded);
    } catch {
      // A blocked or unavailable image does not prevent the document from converting.
    }
  }
  signal?.throwIfAborted();
  return document.html();
}
