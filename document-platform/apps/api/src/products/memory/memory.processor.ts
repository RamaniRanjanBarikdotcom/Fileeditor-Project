import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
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
  constructor(private readonly maintenance: MemoryMaintenanceService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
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
