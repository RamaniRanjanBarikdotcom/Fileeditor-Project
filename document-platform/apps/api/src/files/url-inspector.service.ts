import { Injectable, Logger } from '@nestjs/common';
import { safeRequest, UrlSecurityError } from '@docconv/url-security';

export interface UrlInspectionResult {
  url: string;
  mimeType: string;
  sizeBytes?: number;
  detectedType: string;
}

@Injectable()
export class UrlInspectorService {
  private readonly logger = new Logger(UrlInspectorService.name);

  async inspect(url: string, maxBytes?: number): Promise<UrlInspectionResult> {
    try {
      const response = await safeRequest(url, {
        method: 'HEAD',
        timeoutMs: 10_000,
        maxRedirects: Number(process.env.URL_MAX_REDIRECTS ?? 10),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AppToolkitLab/1.0; +https://apptoolkitlab.com)',
          Accept: 'text/html,application/xhtml+xml,application/pdf,*/*;q=0.8',
        },
        onBlocked: (details) => this.logger.warn({ ...details, event: 'url_destination_blocked' }),
      });
      const mimeType = String(response.headers['content-type'] || 'text/html').split(';')[0]!.trim().toLowerCase();
      const contentLength = Number(response.headers['content-length']);
      const sizeBytes = Number.isSafeInteger(contentLength) && contentLength >= 0 ? contentLength : undefined;
      if (maxBytes !== undefined && sizeBytes !== undefined && sizeBytes > maxBytes &&
          response.status >= 200 && response.status < 300) {
        throw new UrlSecurityError('RESPONSE_TOO_LARGE');
      }
      const detectedType = mimeType.includes('pdf') ? 'pdf'
        : mimeType.includes('csv') ? 'csv'
        : mimeType.includes('json') ? 'json'
        : mimeType.includes('image') ? 'image'
        : mimeType.includes('wordprocessingml') || mimeType.includes('msword') ? 'docx'
        : mimeType.includes('spreadsheetml') || mimeType.includes('ms-excel') ? 'xlsx'
        : mimeType.includes('html') ? 'html' : 'url';
      return { url: response.url, mimeType, sizeBytes, detectedType };
    } catch (error) {
      // Some sites block HEAD. The worker still enforces the policy on its GET.
      if (error instanceof UrlSecurityError && ['REQUEST_FAILED', 'REQUEST_TIMEOUT'].includes(error.code)) {
        return { url, mimeType: 'text/uri-list', detectedType: 'url' };
      }
      throw error;
    }
  }
}
