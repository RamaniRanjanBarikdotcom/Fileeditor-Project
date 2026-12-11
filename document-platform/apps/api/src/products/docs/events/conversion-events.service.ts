import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { CONVERSION_PROGRESS_CHANNEL } from '@docconv/shared-types';
import type Redis from 'ioredis';
import { filter, Subject } from 'rxjs';
import { RedisService } from '../../../common/redis.service';

@Injectable()
export class ConversionEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConversionEventsService.name);
  private readonly updates = new Subject<string>();
  private subscriber?: Redis;

  constructor(private readonly redis: RedisService) {}

  onModuleInit(): void {
    if (!this.redis.isEnabled()) return;
    try {
      this.subscriber = this.redis.getClient().duplicate({ lazyConnect: false });
      this.subscriber.on('error', () => this.logger.warn('Conversion progress subscriber is unavailable.'));
      this.subscriber.on('message', (channel, jobId) => {
        if (channel === CONVERSION_PROGRESS_CHANNEL) this.updates.next(jobId);
      });
      void this.subscriber.subscribe(CONVERSION_PROGRESS_CHANNEL).catch(() => {
        this.logger.warn('Unable to subscribe to conversion progress.');
      });
    } catch {
      this.logger.warn('Conversion progress notifications are unavailable.');
    }
  }

  forJob(jobId: string) {
    return this.subscriber ? this.updates.pipe(filter((id) => id === jobId)) : undefined;
  }

  onModuleDestroy(): void {
    this.subscriber?.disconnect();
    this.updates.complete();
  }
}
