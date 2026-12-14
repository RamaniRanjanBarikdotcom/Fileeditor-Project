import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { apiLogger } from '@docconv/logging';
import { RequestContext } from '../access/request-context';
import { PrismaService } from '../common/prisma.service';
import { MemoryMaintenanceService } from './memory-maintenance.service';

export const MEMORY_QUEUE = 'ai-memory';
export const MEMORY_JOB_MAINTAIN = 'memory-maintain-after-message';
export const MEMORY_JOB_PROJECT_SUMMARY = 'memory-project-summary';
export const MEMORY_JOB_CLEANUP = 'memory-retention-cleanup';

export interface MemoryTaskScope {
  organizationId?: string;
  actorUserId?: string;
  requestId?: string;
}

export interface MemoryConversationTask extends MemoryTaskScope {
  conversationId: string;
  sourceMessageId: string;
  projectId: string;
}

export interface MemorySummaryTask extends MemoryTaskScope {
  projectId: string;
  force?: boolean;
}

@Injectable()
export class MemoryJobsService {
  private readonly queuesEnabled = process.env.REDIS_ENABLED !== 'false';

  constructor(
    @InjectQueue(MEMORY_QUEUE) private readonly queue: Queue,
    private readonly maintenance: MemoryMaintenanceService,
    private readonly prisma: PrismaService,
  ) {}

  async afterMessage(task: MemoryConversationTask) {
    const data = { ...task, requestId: RequestContext.get()?.requestId };
    if (this.queuesEnabled) {
      try {
        await this.queue.add(MEMORY_JOB_MAINTAIN, data, {
          jobId: `memory-${task.sourceMessageId}`,
          attempts: 4,
          backoff: { type: 'exponential', delay: 2_000 },
          removeOnComplete: 500,
          removeOnFail: 1_000,
        });
        await this.queue.add(MEMORY_JOB_CLEANUP, { organizationId: null }, {
          jobId: `memory-cleanup-${new Date().toISOString().slice(0, 10)}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 30,
          removeOnFail: 100,
        });
        return;
      } catch {
        apiLogger.warn({ conversationId: task.conversationId }, 'memory_queue_unavailable_inline_fallback');
      }
    }
    void this.maintainConversation(data).then(() => this.cleanup()).catch(() =>
      apiLogger.warn({ conversationId: task.conversationId }, 'memory_inline_job_failed'));
  }

  async refreshProject(projectId: string, organizationId: string, actorUserId: string) {
    const data = { projectId, organizationId, actorUserId, force: true, requestId: RequestContext.get()?.requestId };
    if (this.queuesEnabled) {
      try {
        await this.queue.add(MEMORY_JOB_PROJECT_SUMMARY, data, {
          jobId: `memory-summary-${projectId}-${Math.floor(Date.now() / 300_000)}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 100,
          removeOnFail: 500,
        });
        return;
      } catch {
        apiLogger.warn({ projectId }, 'memory_summary_queue_unavailable');
      }
    }
    void this.summarizeProject(data).catch(() => apiLogger.warn({ projectId }, 'memory_summary_inline_failed'));
  }

  maintainConversation(task: MemoryConversationTask) {
    return RequestContext.runWithDatabaseScope({ tenantId: task.organizationId }, () => this.maintainScopedConversation(task));
  }

  private async maintainScopedConversation(task: MemoryConversationTask) {
    const conversation = await this.prisma.aiConversation.findFirst({
      where: { id: task.conversationId, organizationId: task.organizationId, userId: task.actorUserId, projectId: task.projectId },
      select: { id: true, organizationId: true, userId: true, projectId: true },
    });
    if (!conversation || !await this.active(conversation.organizationId, conversation.userId)) {
      return { skipped: true, reason: 'creator_lost_access' };
    }
    const message = await this.prisma.aiMessage.findFirst({
      where: { id: task.sourceMessageId, conversationId: conversation.id, organizationId: conversation.organizationId },
      select: { id: true },
    });
    if (!message) return { skipped: true, reason: 'message_missing' };
    return RequestContext.runAsSystem(conversation.organizationId, async () => {
      const extraction = await this.maintenance.extract(conversation.id, message.id);
      const [session, project] = await Promise.all([
        this.maintenance.summarizeConversation(conversation.id),
        this.maintenance.refreshProjectSummary(conversation.projectId),
      ]);
      return { extraction, session, project };
    }, { userId: conversation.userId, requestId: task.requestId });
  }

  summarizeProject(task: MemorySummaryTask) {
    return RequestContext.runWithDatabaseScope({ tenantId: task.organizationId }, () => this.summarizeScopedProject(task));
  }

  private async summarizeScopedProject(task: MemorySummaryTask) {
    const project = await this.prisma.aiProject.findFirst({
      where: { id: task.projectId, organizationId: task.organizationId },
      select: { id: true, organizationId: true, createdByUserId: true },
    });
    const userId = task.actorUserId ?? project?.createdByUserId;
    if (!project || !userId || !await this.active(project.organizationId, userId)) {
      return { skipped: true, reason: 'creator_lost_access' };
    }
    return RequestContext.runAsSystem(project.organizationId,
      () => this.maintenance.refreshProjectSummary(project.id, task.force), { userId, requestId: task.requestId });
  }

  cleanup() {
    return RequestContext.runAsSystem(null, () => this.maintenance.cleanupRetention());
  }

  private async active(organizationId: string, userId: string) {
    const membership = await this.prisma.organizationMember.findFirst({
      where: { organizationId, userId, status: 'ACTIVE', organization: { status: 'ACTIVE' }, user: { status: 'ACTIVE' } },
      select: { id: true },
    });
    return membership !== null;
  }
}
