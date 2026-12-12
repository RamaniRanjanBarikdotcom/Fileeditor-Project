import { Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { RedisService } from './redis.service';

@Injectable()
export class PublicReadCache {
  constructor(private readonly redis: RedisService) {}

  async read<T>(scope: string, filters: unknown[], load: () => Promise<T>): Promise<T> {
    if (process.env.FEATURE_PLATFORM_READ_CACHE !== 'true') return load();
    const version = await this.redis.get(`platform:public-cache:${scope}:version`) ?? 'initial';
    const hash = createHash('sha256').update(JSON.stringify(filters)).digest('hex');
    const key = `platform:public-cache:${scope}:${version}:${hash}`;
    const cached = await this.redis.get(key);
    if (cached) {
      try { return JSON.parse(cached) as T; } catch {}
    }
    const value = await load();
    await this.redis.set(key, JSON.stringify(value), 30);
    return value;
  }

  async invalidate(scope: string) {
    if (process.env.FEATURE_PLATFORM_READ_CACHE === 'true') {
      await this.redis.set(`platform:public-cache:${scope}:version`, randomUUID());
    }
  }
}
