import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { RequestContext } from '../access/request-context';
import { PrismaService } from '../common/prisma.service';

@Injectable()
export class MemoryAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async assertMembership(userId: string, organizationId?: string) {
    if (!organizationId) throw new ForbiddenException('An active organization is required.');
    const request = RequestContext.access();
    if (request?.userId === userId && request.organizationId === organizationId &&
      (request.isSuperAdmin || request.memberStatus === 'ACTIVE')) return;
    const membership = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { status: true },
    });
    if (membership?.status !== 'ACTIVE') throw new ForbiddenException('You do not have access to this organization.');
  }

  async project(userId: string, organizationId: string | undefined, projectId: string) {
    await this.assertMembership(userId, organizationId);
    const project = await this.prisma.aiProject.findFirst({
      where: { id: projectId, organizationId },
    });
    if (!project) throw new NotFoundException('AI project not found.');
    return project;
  }

  async conversation(userId: string, organizationId: string | undefined, conversationId: string) {
    await this.assertMembership(userId, organizationId);
    const conversation = await this.prisma.aiConversation.findFirst({
      where: { id: conversationId, organizationId, userId },
      include: { project: true },
    });
    if (!conversation) throw new NotFoundException('Conversation not found.');
    return conversation;
  }
}
