import { BullModule, Processor, WorkerHost } from '@nestjs/bullmq';
import { BadRequestException, Controller, HttpCode, Module, Param, Post, Req, type RawBodyRequest } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { Request } from 'express';
import { BILLING_EVENTS_QUEUE, BillingEventsService, billingQueue } from './billing-events.service';
import { BillingProvidersModule } from './providers/providers.module';

@Controller('webhooks/platform')
class BillingWebhooksController {
  constructor(private readonly events: BillingEventsService) {}

  @Post(':provider')
  @HttpCode(202)
  async webhook(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>) {
    if (provider !== 'stripe' && provider !== 'razorpay') throw new BadRequestException('Unknown billing provider.');
    const signature = req.get(provider === 'stripe' ? 'stripe-signature' : 'x-razorpay-signature');
    if (!req.rawBody?.length || !signature) throw new BadRequestException('A signed webhook body is required.');
    await this.events.accept(provider, req.rawBody, signature, req.get('x-razorpay-event-id'));
    return { received: true };
  }
}

@Processor(BILLING_EVENTS_QUEUE, { concurrency: billingQueue.concurrency })
class BillingEventWorker extends WorkerHost {
  constructor(private readonly events: BillingEventsService) { super(); }

  async process(job: Job<{ eventId: string }>) {
    await this.events.process(job.data.eventId, new Date(), AbortSignal.timeout(billingQueue.timeoutMs));
  }
}

@Module({
  imports: [BillingProvidersModule, BullModule.registerQueue({
    ...billingQueue,
    defaultJobOptions: {
      attempts: 6, backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: { age: 86_400, count: 10_000 }, removeOnFail: { age: 604_800, count: 10_000 },
    },
  })],
  controllers: [BillingWebhooksController],
  providers: [BillingEventsService, BillingEventWorker],
})
export class BillingEventsModule {}
