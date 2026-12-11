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
    return this.pandoc.convert(
      Readable.from(Buffer.from(sanitized, 'utf8')),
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
  const escaped = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const baseTag = `<base href="${escaped}">`;
  if (/<base\b/i.test(html)) return html.replace(/<base\b[^>]*>/i, baseTag);
  if (/<head\b/i.test(html)) return html.replace(/<head\b[^>]*>/i, (head) => head + baseTag);
  return `<head>${baseTag}</head>${html}`;
}
