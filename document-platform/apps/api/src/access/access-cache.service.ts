import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../common/redis.service';
import type { AccessContext } from './access-context';

const MAX_LOCAL_ENTRIES = 5_000;
type PermissionSets = 'apps' | 'ceiling' | 'tenantPermissions' | 'platformPermissions';
type CachedContext = Omit<AccessContext, PermissionSets> & Record<PermissionSets, string[]>;
interface CacheEntry {
  value: CachedContext;
  nextExpiry: number;
}

@Injectable()
export class AccessCacheService {
  private readonly local = new Map<string, CacheEntry>();

  constructor(private readonly redis: RedisService, private readonly config: ConfigService) {}

  static key(
    userId: string, organizationId: string | null, userVersion: number,
    tenantVersion: number, manifestHash: string, flagsHash: string,
  ): string {
    return ['access', 'v1', userId, organizationId ?? '-', userVersion, tenantVersion, manifestHash, flagsHash].join(':');
  }

  async get(key: string): Promise<AccessContext | undefined> {
    const usesRedis = this.redis.isEnabled();
    let entry: CacheEntry | undefined;
    if (usesRedis) {
      const raw = await this.redis.get(key);
      if (!raw) return undefined;
      try {
        entry = JSON.parse(raw) as CacheEntry;
      } catch {
        return undefined;
      }
    } else {
      entry = this.local.get(key);
      this.local.delete(key);
    }
    if (!entry || !Number.isFinite(entry.nextExpiry) || entry.nextExpiry <= Date.now()) return undefined;
    const { value } = entry;
    if (!Array.isArray(value?.apps) || !Array.isArray(value.ceiling) ||
        !Array.isArray(value.tenantPermissions) || !Array.isArray(value.platformPermissions)) {
      return undefined;
    }
    if (!usesRedis) this.local.set(key, entry);
    return {
      ...value,
      apps: new Set(value.apps),
      ceiling: new Set(value.ceiling),
      tenantPermissions: new Set(value.tenantPermissions),
      platformPermissions: new Set(value.platformPermissions),
    };
  }

  async set(key: string, context: AccessContext, nextExpiry = Infinity): Promise<void> {
    const configured = Number(this.config.get<string>('ACCESS_CACHE_TTL_SECONDS', '300'));
    const maxTtl = Number.isSafeInteger(configured) && configured > 0 ? configured : 300;
    const now = Date.now();
    const ttl = Math.min(maxTtl, Math.floor((nextExpiry - now) / 1000));
    if (ttl <= 0) return;
    const entry: CacheEntry = {
      nextExpiry: now + ttl * 1000,
      value: {
        ...context,
        apps: [...context.apps],
        ceiling: [...context.ceiling],
        tenantPermissions: [...context.tenantPermissions],
        platformPermissions: [...context.platformPermissions],
      },
    };
    if (this.redis.isEnabled()) {
      await this.redis.set(key, JSON.stringify(entry), ttl);
      return;
    }

    this.local.delete(key);
    this.local.set(key, entry);
    if (this.local.size > MAX_LOCAL_ENTRIES) {
      const oldest = this.local.keys().next();
      if (!oldest.done) this.local.delete(oldest.value);
    }
  }
}
