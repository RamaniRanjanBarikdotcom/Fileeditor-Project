import type { Prisma } from '@prisma/client';
import { conversionPreviousStates } from '@docconv/shared-types';

type TargetStatus = Parameters<typeof conversionPreviousStates>[0];

export async function transitionConversion(
  tx: Pick<Prisma.TransactionClient, 'conversionJob'>,
  condition: Prisma.ConversionJobWhereInput,
  status: TargetStatus,
  data: Prisma.ConversionJobUpdateManyMutationInput = {},
): Promise<boolean> {
  const updated = await tx.conversionJob.updateMany({
    where: { ...condition, status: { in: conversionPreviousStates(status) } },
    data: { ...data, status },
  });
  return updated.count === 1;
}

export function claimConversion(
  tx: Pick<Prisma.TransactionClient, 'conversionJob'>,
  id: string,
  attemptCount: number,
  startedAt: Date,
) {
  return transitionConversion(tx, { id, attemptCount }, 'PROCESSING', {
    startedAt,
    progress: 10,
    attemptCount: { increment: 1 },
  });
}

export function conversionOutputKey(
  job: { id: string; organizationId: string; userId: string; targetFormat: string; attemptCount: number; outputStoragePrefix?: string | null },
): string {
  const extension = job.targetFormat === 'markdown' ? 'md' : job.targetFormat;
  const prefix = job.outputStoragePrefix ?? `organizations/${job.organizationId}/users/${job.userId}/outputs`;
  return `${prefix}/${job.id}-${job.attemptCount}.${extension}`;
}
