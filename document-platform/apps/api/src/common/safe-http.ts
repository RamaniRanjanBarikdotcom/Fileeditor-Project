import { Logger } from '@nestjs/common';
import { safeRequest } from '@docconv/url-security';
import axios, { AxiosError, type AxiosResponse } from 'axios';

const logger = new Logger('OutboundHttp');

export const safeHttp = axios.create({
  adapter: async (config) => {
    if (config.data != null && typeof config.data !== 'string' && !Buffer.isBuffer(config.data)) {
      throw new AxiosError('Unsupported outbound request body.', AxiosError.ERR_BAD_REQUEST);
    }
    if (config.data != null && config.maxBodyLength !== undefined && config.maxBodyLength >= 0 &&
        Buffer.byteLength(config.data) > config.maxBodyLength) {
      throw new AxiosError('Outbound request exceeds the body size limit.', AxiosError.ERR_BAD_REQUEST);
    }
    const headers = Object.fromEntries(
      Object.entries(config.headers.toJSON(true)).map(([key, value]) => [key, String(value)]),
    );
    const received = await safeRequest(axios.getUri(config), {
      method: config.method,
      headers,
      body: config.data ?? undefined,
      timeoutMs: config.timeout,
      maxBytes: config.maxContentLength,
      maxRedirects: config.maxRedirects,
      followRedirects: config.maxRedirects !== 0,
      signal: config.signal as AbortSignal | undefined,
      onBlocked: (details) => logger.warn({ ...details, event: 'url_destination_blocked' }),
    });
    const response: AxiosResponse = {
      config,
      status: received.status,
      statusText: '',
      headers: received.headers,
      data: config.responseType === 'arraybuffer' ? received.body : received.body.toString('utf8'),
    };
    if (!config.validateStatus || config.validateStatus(response.status)) return response;
    const code = response.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST;
    throw new AxiosError(`Remote server returned HTTP ${response.status}.`, code, config, undefined, response);
  },
});
