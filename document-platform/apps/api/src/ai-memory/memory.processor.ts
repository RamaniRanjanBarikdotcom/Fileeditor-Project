import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import {
  MEMORY_JOB_MAINTAIN,
  MEMORY_JOB_CLEANUP,
  MEMORY_JOB_PROJECT_SUMMARY,
  MEMORY_QUEUE,
  MemoryJobsService,
  type MemoryConversationTask,
  type MemorySummaryTask,
} from './memory-jobs.service';

@Processor(MEMORY_QUEUE)
export class MemoryProcessor extends WorkerHost {
  constructor(private readonly jobs: MemoryJobsService) {
    super();
  }

  async process(job: Job<MemoryConversationTask | MemorySummaryTask>): Promise<unknown> {
    if (job.name === MEMORY_JOB_MAINTAIN && 'conversationId' in job.data) {
      return this.jobs.maintainConversation(job.data);
    }
    if (job.name === MEMORY_JOB_PROJECT_SUMMARY) return this.jobs.summarizeProject(job.data);
    if (job.name === MEMORY_JOB_CLEANUP) return this.jobs.cleanup();
    return { skipped: true, reason: 'unknown_job' };
  }
}
