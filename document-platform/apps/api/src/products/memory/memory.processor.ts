import { observeJob } from '@docconv/logging';
import { RedisService } from '../../common/redis.service';
import { queueFairnessEnabled, runTenantQueueJob } from '@docconv/shared-types';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { DelayedError, Job } from 'bullmq';
import {
  MEMORY_JOB_MAINTAIN,
  MEMORY_JOB_CLEANUP,
  MEMORY_JOB_PROJECT_SUMMARY,
  MEMORY_QUEUE,
  memoryQueue,
} from './memory-jobs.service';
import { MemoryMaintenanceService } from './memory-maintenance.service';

@Processor(MEMORY_QUEUE, { concurrency: memoryQueue.concurrency })
export class MemoryProcessor extends WorkerHost {
  constructor(private readonly maintenance: MemoryMaintenanceService, private readonly redis: RedisService) {
    super();
  }

  async process(job: Job, token?: string): Promise<unknown> {
    return observeJob(() => this.redis.getClient(), 'memory', job.id, job.data.organizationId,
      () => this.processWithFairness(job, token));
  }

  private async processWithFairness(job: Job, token?: string) {
    if (!queueFairnessEnabled()) return this.processJob(job);
    return runTenantQueueJob(this.redis.getClient(), memoryQueue.id, job.data.organizationId,
      memoryQueue.timeoutMs, async (until) => {
        await job.moveToDelayed(until, token);
        throw new DelayedError();
      }, () => this.processJob(job));
  }

  private async processJob(job: Job) {
    const deadline = AbortSignal.timeout(memoryQueue.timeoutMs);
    if (job.name === MEMORY_JOB_MAINTAIN) {
      const { conversationId, sourceMessageId, projectId } = job.data as {
        conversationId: string;
        sourceMessageId: string;
        projectId: string;
      };
      const extraction = await this.maintenance.extract(conversationId, sourceMessageId, deadline);
      const [session, project] = await Promise.all([
        this.maintenance.summarizeConversation(conversationId, deadline),
        this.maintenance.refreshProjectSummary(projectId, false, deadline),
      ]);
      return { extraction, session, project };
    }
    if (job.name === MEMORY_JOB_PROJECT_SUMMARY) {
      return this.maintenance.refreshProjectSummary(
        String(job.data.projectId),
        Boolean(job.data.force),
        deadline,
      );
    }
    if (job.name === MEMORY_JOB_CLEANUP) {
      return this.maintenance.cleanupRetention(deadline);
    }
    return { skipped: true, reason: 'unknown_job' };
  }
}
