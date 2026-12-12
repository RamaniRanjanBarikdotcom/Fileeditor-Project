import { Controller, Get, Headers, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { metricTokenMatches, productMetrics, productQueueDepth } from './platform-metrics';

@Controller('metrics')
export class MetricsController {
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService) {}

  @Get()
  async read(@Headers('authorization') authorization: string | undefined) {
    if (process.env.FEATURE_PLATFORM_OBSERVABILITY !== 'true') throw new NotFoundException();
    if (!metricTokenMatches(process.env.PLATFORM_METRICS_TOKEN, authorization)) throw new UnauthorizedException();
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [products, queues, usage] = await Promise.all([
      productMetrics(this.redis.getClient(), now),
      productQueueDepth(this.redis.getClient()),
      this.prisma.$queryRaw<Array<{ key: string; used: bigint }>>`
        SELECT key, SUM(used) AS used FROM platform.usage_counters WHERE period_start = ${month} GROUP BY key
      `,
    ]);
    return { products, queues, usage: usage.map((row) => ({ key: row.key, used: Number(row.used) })) };
  }
}
