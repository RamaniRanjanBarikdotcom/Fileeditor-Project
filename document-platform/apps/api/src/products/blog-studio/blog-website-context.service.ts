import { safeHttp } from '../../common/safe-http';
import { BadRequestException, Injectable } from '@nestjs/common';

@Injectable()
export class BlogWebsiteContextService {

  async fetch(url: string): Promise<string> {
    let response;
    try {
      response = await safeHttp.get<string>(url.trim(), {
        timeout: 12_000,
        maxRedirects: 3,
        responseType: 'text',
        maxContentLength: 1_000_000,
        validateStatus: () => true,
        headers: {
          'User-Agent': 'AppToolkitLab-BlogStudio/1.0 (+https://apptoolkitlab.com)',
          Accept: 'text/html,text/plain;q=0.9',
        },
      });
    } catch {
      throw new BadRequestException('Brand website could not be retrieved safely.');
    }
    if (response.status < 200 || response.status >= 300) {
      throw new BadRequestException(`Brand website returned status ${response.status}.`);
    }
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      throw new BadRequestException('Brand website must return HTML or plain text.');
    }
    return normalizeWebsiteText(String(response.data)).slice(0, 8_000);
  }
}

function normalizeWebsiteText(value: string): string {
  return value
    .replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}
