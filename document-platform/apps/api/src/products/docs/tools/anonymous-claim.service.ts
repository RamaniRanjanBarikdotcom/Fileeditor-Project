import { featureEnabled } from '@docconv/shared-types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../../common/prisma.service';
import { AnonymousQuotaService } from './anonymous-quota.service';

type ClaimableJob = {
  id: string;
  source_file_id: string;
  output_file_id: string | null;
  user_id: string;
  organization_id: string;
};

export function anonymousOwnerHash(anonId: string): string {
  return createHash('sha256').update(anonId).digest('hex');
}

@Injectable()
export class AnonymousClaimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly quota: AnonymousQuotaService,
    private readonly config: ConfigService,
  ) {}

  async claim(cookies: Record<string, string> | undefined, userId: string, orgId: string): Promise<number> {
    if (!featureEnabled(this.config.get('FEATURE_ANONYMOUS_CLAIM'))) return 0;
    const anonId = this.quota.readAnonId(cookies);
    if (!anonId) return 0;

    return this.prisma.$transaction(async (tx) => {
      const jobs = await tx.$queryRaw<ClaimableJob[]>`
        SELECT id, source_file_id, output_file_id, user_id, organization_id
        FROM public.conversion_jobs
        WHERE anonymous_owner_hash = ${anonymousOwnerHash(anonId)}
          AND expires_at > CURRENT_TIMESTAMP
        ORDER BY id
        FOR UPDATE
      `;
      const destination = { userId, organizationId: orgId };
      for (const job of jobs) {
        const source = { userId: job.user_id, organizationId: job.organization_id };
        const files = [job.source_file_id, ...(job.output_file_id ? [job.output_file_id] : [])];
        await tx.conversionJob.updateMany({
          where: { id: job.id, ...source },
          data: { ...destination, anonymousOwnerHash: null },
        });
        await tx.storedFile.updateMany({ where: { id: { in: files }, ...source }, data: destination });
        await tx.quotaReservation.updateMany({ where: { conversionJobId: job.id, ...source }, data: destination });
        await tx.usageRecord.updateMany({ where: { conversionJobId: job.id, ...source }, data: destination });
      }
      return jobs.length;
    });
  }
}
