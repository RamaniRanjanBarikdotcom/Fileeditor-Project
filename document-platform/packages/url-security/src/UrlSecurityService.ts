import * as dns from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import type { LookupFunction } from 'node:net';
import ipaddr from 'ipaddr.js';

const DNS_TIMEOUT_MS = 5_000;

const messages = {
  INVALID_URL: 'Enter a valid URL without embedded credentials.',
  BLOCKED_PRIVATE_NETWORK: 'Access to this network is forbidden.',
  DNS_FAILURE: 'Could not resolve the remote hostname.',
  UNSUPPORTED_PROTOCOL: 'Only HTTP and HTTPS URLs are supported.',
  REDIRECT_BLOCKED: 'The remote server redirected to a blocked destination.',
  REDIRECT_LIMIT: 'The remote server returned too many redirects.',
  RESPONSE_TOO_LARGE: 'The remote response exceeds the allowed size.',
  REQUEST_TIMEOUT: 'The remote request timed out.',
  REQUEST_FAILED: 'The remote server could not be reached.',
} as const;

export type UrlSecurityCode = keyof typeof messages;
export type BlockedAddressLogger = (details: { hostname: string; address: string }) => void;

export class UrlSecurityError extends Error {
  constructor(readonly code: UrlSecurityCode) {
    super(messages[code]);
    this.name = 'UrlSecurityError';
  }
}

/** Only public unicast addresses may be used as outbound destinations. */
export function isSafeIp(address: string): boolean {
  try {
    return ipaddr.process(address).range() === 'unicast';
  } catch {
    return false;
  }
}

function assertPublicHostname(hostname: string, onBlocked?: BlockedAddressLogger): void {
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.internal')) {
    throw new UrlSecurityError('BLOCKED_PRIVATE_NETWORK');
  }
  if (ipaddr.isValid(hostname) && !isSafeIp(hostname)) {
    onBlocked?.({ hostname, address: hostname });
    throw new UrlSecurityError('BLOCKED_PRIVATE_NETWORK');
  }
}

function normalizedHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
}

export function validateHttpUrl(value: string | URL, onBlocked?: BlockedAddressLogger): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UrlSecurityError('INVALID_URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UrlSecurityError('UNSUPPORTED_PROTOCOL');
  }
  if (url.username || url.password) throw new UrlSecurityError('INVALID_URL');
  assertPublicHostname(normalizedHostname(url), onBlocked);
  return url;
}

async function resolvePublicAddresses(
  hostname: string,
  onBlocked?: BlockedAddressLogger,
): Promise<dns.LookupAddress[]> {
  assertPublicHostname(hostname.replace(/\.$/, '').toLowerCase(), onBlocked);
  let timer: NodeJS.Timeout | undefined;
  let answers: dns.LookupAddress[];
  try {
    answers = await Promise.race([
      dns.promises.lookup(hostname, { all: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new UrlSecurityError('DNS_FAILURE')), DNS_TIMEOUT_MS);
        timer.unref();
      }),
    ]);
  } catch {
    throw new UrlSecurityError('DNS_FAILURE');
  } finally {
    clearTimeout(timer);
  }
  if (!answers.length) throw new UrlSecurityError('DNS_FAILURE');
  for (const { address } of answers) {
    if (!isSafeIp(address)) {
      onBlocked?.({ hostname, address });
      throw new UrlSecurityError('BLOCKED_PRIVATE_NETWORK');
    }
  }
  return answers;
}

export function createSafeLookup(onBlocked?: BlockedAddressLogger): LookupFunction {
  return (hostname, options, callback) => {
    void resolvePublicAddresses(hostname, onBlocked).then((answers) => {
      const family = Number(options.family) || 0;
      const matching = family ? answers.filter((answer) => answer.family === family) : answers;
      if (!matching.length) {
        callback(new UrlSecurityError('DNS_FAILURE'), '', 0);
        return;
      }
      const [first] = matching;
      if (options.all) callback(null, matching);
      else callback(null, first.address, first.family);
    }, (error: UrlSecurityError) => callback(error, '', 0));
  };
}

export const safeDnsLookup = createSafeLookup();

export function createSafeHttpAgent(options?: http.AgentOptions): http.Agent {
  return new http.Agent({ keepAlive: false, ...options, lookup: safeDnsLookup });
}

export function createSafeHttpsAgent(options?: https.AgentOptions): https.Agent {
  return new https.Agent({ keepAlive: false, ...options, lookup: safeDnsLookup });
}

export class UrlSecurityService {
  async validateUrl(urlString: string, onBlocked?: BlockedAddressLogger): Promise<void> {
    const url = validateHttpUrl(urlString, onBlocked);
    const hostname = normalizedHostname(url);
    if (!ipaddr.isValid(hostname)) await resolvePublicAddresses(hostname, onBlocked);
  }
}
