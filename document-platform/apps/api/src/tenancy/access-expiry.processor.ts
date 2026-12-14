import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { ACCESS_EXPIRY_JOB, ACCESS_EXPIRY_QUEUE, AccessExpiryService } from './access-expiry.service';

@Processor(ACCESS_EXPIRY_QUEUE)
export class AccessExpiryProcessor extends WorkerHost {
  constructor(private readonly expiry: AccessExpiryService) {
    super();
  }

  async process(job: Job) {
    if (job.name === ACCESS_EXPIRY_JOB) return this.expiry.run();
  }
}
