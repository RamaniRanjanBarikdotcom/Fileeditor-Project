import { AsyncLocalStorage } from 'node:async_hooks';
import { Global, Injectable, Module, ServiceUnavailableException } from '@nestjs/common';
import { PlatformDocumentExports } from '@docconv/platform-sdk';

const authorization = new AsyncLocalStorage<string | undefined>();

export function withBlogExportAuthorization<T>(bearer: string | undefined, run: () => T): T {
  return authorization.run(bearer, run);
}

@Injectable()
class BlogCoreExports implements PlatformDocumentExports {
  async queue(_userId: string, _orgId: string, html: string, format: 'docx' | 'pdf') {
    const source = await this.request<{ id: string }>('/files/paste', { content: html, format: 'html' });
    return this.request<{ id: string }>('/conversions', { sourceFileId: source.id, targetFormat: format, settings: {} });
  }

  getJobStatus(id: string, _orgId: string, _userId: string) {
    return this.request<{ status: string; errorMessage: string | null; progress: number }>(`/conversions/${encodeURIComponent(id)}`);
  }

  async getDownloadUrl(id: string, _orgId: string, _userId: string) {
    const result = await this.request<{ url: string }>(`/conversions/${encodeURIComponent(id)}/download-url`, {});
    return result.url;
  }

  private async request<T>(path: string, body?: object): Promise<T> {
    const bearer = authorization.getStore();
    const target = process.env.BLOG_CORE_API_URL;
    if (!target || !bearer?.startsWith('Bearer ')) throw new ServiceUnavailableException('Document exports are unavailable.');
    const url = new URL(`/api/v1${path}`, target);
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: bearer, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    }).catch(() => { throw new ServiceUnavailableException('The document export service is unavailable.'); });
    if (!response.ok) throw new ServiceUnavailableException('The document export service could not complete this request.');
    const { data } = await response.json() as { data: T };
    return data;
  }
}

@Global()
@Module({
  providers: [{ provide: PlatformDocumentExports, useClass: BlogCoreExports }],
  exports: [PlatformDocumentExports],
})
export class BlogCoreExportsModule {}
