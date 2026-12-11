import * as http from 'node:http';
import * as https from 'node:https';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import {
  type BlockedAddressLogger,
  createSafeLookup,
  UrlSecurityError,
  validateHttpUrl,
} from './UrlSecurityService.js';

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const CONNECT_TIMEOUT_MS = 10_000;
const REDIRECT_LIMIT = 10;
const decoders = new Map([
  ['gzip', createGunzip],
  ['deflate', createInflate],
  ['br', createBrotliDecompress],
]);

export interface SafeRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
  followRedirects?: boolean;
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onBlocked?: BlockedAddressLogger;
}

export interface SafeResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  url: string;
  body: Buffer;
}

function limit(value: number | undefined, fallback: number): number {
  return Number.isSafeInteger(value) && value! > 0 ? value! : fallback;
}

function open(
  url: URL,
  options: SafeRequestOptions,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? https.request : http.request;
    const headers: Record<string, string> = {
      'accept-encoding': 'identity',
      ...options.headers,
    };
    if (options.body !== undefined) {
      headers['content-length'] = String(Buffer.byteLength(options.body));
    }
    const request = send(url, {
      method: options.method || 'GET',
      headers,
      agent: false,
      lookup: createSafeLookup(options.onBlocked),
      signal,
    }, resolve);
    request.once('socket', (socket) => {
      const connectedEvent = url.protocol === 'https:' ? 'secureConnect' : 'connect';
      const timer = setTimeout(() => request.destroy(new UrlSecurityError('REQUEST_TIMEOUT')), CONNECT_TIMEOUT_MS);
      timer.unref();
      socket.once(connectedEvent, () => clearTimeout(timer));
      socket.once('close', () => clearTimeout(timer));
    });
    request.once('error', (error) => {
      reject(error instanceof UrlSecurityError
        ? error
        : new UrlSecurityError(signal.aborted ? 'REQUEST_TIMEOUT' : 'REQUEST_FAILED'));
    });
    request.end(options.body);
  });
}

async function readBody(response: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  const decoder = decoders.get(String(response.headers['content-encoding'] || '').toLowerCase())?.();
  const input = decoder ? response.pipe(decoder) : response;
  const chunks: Buffer[] = [];
  let length = 0;
  const stopDecoder = (error: Error) => decoder?.destroy(error);
  if (decoder) response.once('error', stopDecoder);
  try {
    if (Number(response.headers['content-length']) > maxBytes) {
      throw new UrlSecurityError('RESPONSE_TOO_LARGE');
    }
    let received = 0;
    const enforceWireLimit = (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes) {
        const error = new UrlSecurityError('RESPONSE_TOO_LARGE');
        decoder?.destroy(error);
        response.destroy();
      }
    };
    if (decoder) response.on('data', enforceWireLimit);
    for await (const chunk of input) {
      length += chunk.length;
      if (length > maxBytes) throw new UrlSecurityError('RESPONSE_TOO_LARGE');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, length);
  } finally {
    response.off('error', stopDecoder);
    response.destroy();
    decoder?.destroy();
  }
}

export async function safeRequest(value: string | URL, options: SafeRequestOptions = {}): Promise<SafeResponse> {
  const timeout = AbortSignal.timeout(limit(options.timeoutMs, 30_000));
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const maxBytes = limit(options.maxBytes, 10 * 1024 * 1024);
  const maxRedirects = Math.min(REDIRECT_LIMIT, options.maxRedirects === 0
    ? 0
    : limit(options.maxRedirects, REDIRECT_LIMIT));
  let request = options;
  let current = validateHttpUrl(value, options.onBlocked);
  for (let redirects = 0; ; redirects++) {
    try {
      const response = await open(current, request, signal);
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (options.followRedirects !== false && REDIRECT_STATUS.has(status) && location) {
        response.destroy();
        if (redirects >= maxRedirects) throw new UrlSecurityError('REDIRECT_LIMIT');
        let next: URL;
        try {
          next = validateHttpUrl(new URL(location, current), options.onBlocked);
        } catch {
          throw new UrlSecurityError('REDIRECT_BLOCKED');
        }
        const method = (request.method || 'GET').toUpperCase();
        const becomesGet = (status === 303 && method !== 'HEAD') ||
          ((status === 301 || status === 302) && method === 'POST');
        if (next.origin !== current.origin && !becomesGet && request.body !== undefined) {
          throw new UrlSecurityError('REDIRECT_BLOCKED');
        }
        const headers = Object.fromEntries(Object.entries(request.headers ?? {}).filter(([name]) => {
          const key = name.toLowerCase();
          if (becomesGet && key.startsWith('content-')) return false;
          return next.origin === current.origin || ['accept', 'user-agent'].includes(key);
        }));
        request = { ...request, headers, ...(becomesGet ? { method: 'GET', body: undefined } : {}) };
        current = next;
        continue;
      }
      const body = request.method?.toUpperCase() === 'HEAD'
        ? Buffer.alloc(0)
        : await readBody(response, maxBytes);
      return { status, headers: response.headers, url: current.href, body };
    } catch (error) {
      if (redirects > 0 && error instanceof UrlSecurityError && error.code === 'BLOCKED_PRIVATE_NETWORK') {
        throw new UrlSecurityError('REDIRECT_BLOCKED');
      }
      if (error instanceof UrlSecurityError) throw error;
      throw new UrlSecurityError(signal.aborted ? 'REQUEST_TIMEOUT' : 'REQUEST_FAILED');
    }
  }
}
