import type { MarketplaceCredentials } from '@docconv/storage';
import type Redis from 'ioredis';

export type MarketplaceRate = { capacity: number; windowMs: number };
export type MarketplacePage = { items: unknown[]; cursor: string; more: boolean };
export type MarketplacePageRequest = { cursor: string | null; signal: AbortSignal };

export interface MarketplaceConnector {
  readonly rate: MarketplaceRate;
  listProducts(request: MarketplacePageRequest): Promise<MarketplacePage>;
  getInventory(request: MarketplacePageRequest): Promise<MarketplacePage>;
  listOrders(since: Date, request: MarketplacePageRequest): Promise<MarketplacePage>;
  updatePrice(externalId: string, amountMinor: number, currency: string, key: string, signal: AbortSignal): Promise<void>;
  updateInventory(externalId: string, location: string, quantity: number, key: string, signal: AbortSignal): Promise<void>;
}

export class MarketplaceRateLimitError extends Error {
  constructor(readonly retryAfterMs: number) {
    super('MARKETPLACE_RATE_LIMITED');
  }
}

export function retryAfterMs(header?: string, now = Date.now()) {
  const parsed = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - now;
  return Number.isFinite(parsed) ? Math.min(300_000, Math.max(1000, parsed)) : 1000;
}

const bucketScript = `
local t = redis.call('TIME')
local now = tonumber(t[1])*1000 + math.floor(tonumber(t[2])/1000)
local capacity, window = tonumber(ARGV[1]), tonumber(ARGV[2])
local state = redis.call('HMGET', KEYS[1], 'tokens', 'time', 'blocked')
local tokens = math.min(capacity, tonumber(state[1] or capacity) + math.max(0, now - tonumber(state[2] or now)) * capacity / window)
local blocked = tonumber(state[3] or 0)
if blocked > now then return blocked - now end
local wait = 0
if tokens >= 1 then tokens = tokens - 1 else wait = math.ceil((1-tokens)*window/capacity) end
redis.call('HSET', KEYS[1], 'tokens', tokens, 'time', now)
redis.call('PEXPIRE', KEYS[1], 2*window)
return wait
`;

const pauseScript = `
local t = redis.call('TIME')
local now = tonumber(t[1])*1000 + math.floor(tonumber(t[2])/1000)
local expiry = math.max(tonumber(redis.call('HGET', KEYS[1], 'blocked') or 0), now + tonumber(ARGV[1]))
redis.call('HSET', KEYS[1], 'blocked', expiry)
redis.call('PEXPIRE', KEYS[1], expiry - now + 1000)
`;

function rateKey(connectionId: string) {
  return `commerce:marketplace-rate:${connectionId}`;
}

export async function takeMarketplaceToken(redis: Redis, connectionId: string, rate: MarketplaceRate) {
  if (!Number.isSafeInteger(rate.capacity) || !Number.isSafeInteger(rate.windowMs) || rate.capacity < 1 || rate.windowMs < 100) {
    throw new Error('Invalid marketplace rate limit.');
  }
  return Number(await redis.eval(bucketScript, 1, rateKey(connectionId), rate.capacity, rate.windowMs));
}

export async function pauseMarketplace(redis: Redis, connectionId: string, duration: number) {
  const delay = Number.isFinite(duration) ? Math.min(300_000, Math.max(1000, Math.ceil(duration))) : 1000;
  await redis.eval(pauseScript, 1, rateKey(connectionId), delay);
  return delay;
}

export class FakeMarketplaceConnector implements MarketplaceConnector {
  readonly rate = { capacity: 3, windowMs: 3000 };
  private readonly createdAt: string;
  private readonly writes = new Map<string, string>();

  constructor(private readonly fixtureId: string, createdAt: Date) {
    this.createdAt = createdAt.toISOString();
  }

  private page(records: unknown[], request: MarketplacePageRequest): MarketplacePage {
    request.signal.throwIfAborted();
    const index = request.cursor ? Number(request.cursor.replace(/^fixture-/, '')) : 0;
    if (!Number.isInteger(index) || index < 0 || index > records.length) throw new Error('INVALID_MARKETPLACE_CURSOR');
    const next = Math.min(index + 1, records.length);
    return { items: records.slice(index, next), cursor: `fixture-${next}`, more: next < records.length };
  }

  async listProducts(request: MarketplacePageRequest) {
    return this.page([1, 2].map((id) => ({
      externalId: `p-${id}`, sku: `SYN-${id}`, title: `Synthetic listing ${id}`, updatedAt: this.createdAt,
    })), request);
  }

  async getInventory(request: MarketplacePageRequest) {
    return this.page([1, 2].map((id) => ({
      externalProductId: `p-${id}`, locationId: 'fixture-location', quantity: 10 + id, capturedAt: this.createdAt,
    })), request);
  }

  async listOrders(_since: Date, request: MarketplacePageRequest) {
    return this.page([{
      externalId: this.fixtureId + '-order', orderedAt: this.createdAt, status: 'paid', currency: 'USD', totalMinor: 1499,
      items: [{ externalProductId: 'p-1', qty: 1, priceMinor: 1499, feeMinor: 49 }],
    }], request);
  }

  private recordWrite(key: string, value: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const prior = this.writes.get(key);
    if (prior !== undefined && prior !== value) throw new Error('MARKETPLACE_IDEMPOTENCY_CONFLICT');
    this.writes.set(key, value);
  }

  async updatePrice(externalId: string, amountMinor: number, currency: string, key: string, signal: AbortSignal) {
    this.recordWrite(key, JSON.stringify([externalId, amountMinor, currency]), signal);
  }

  async updateInventory(externalId: string, location: string, quantity: number, key: string, signal: AbortSignal) {
    this.recordWrite(key, JSON.stringify([externalId, location, quantity]), signal);
  }
}

export function marketplaceConnector(
  marketplace: string, externalId: string, connectedAt: Date, credentials: MarketplaceCredentials,
) {
  if (marketplace === 'fixture' && process.env.FEATURE_COMMERCE_FAKE === 'true' && credentials.accessToken.startsWith('fixture-')) {
    return new FakeMarketplaceConnector(externalId, connectedAt);
  }
  throw new Error('MARKETPLACE_CONNECTOR_UNAVAILABLE');
}
