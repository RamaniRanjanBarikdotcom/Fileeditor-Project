import type { TenantStatus } from '@prisma/client';
import { DelayedError, type Job } from 'bullmq';

export async function deferInactiveConversion(
  status: TenantStatus, job: Pick<Job, 'moveToDelayed'>, token?: string,
): Promise<void> {
  if (status === 'ACTIVE') return;
  await job.moveToDelayed(Date.now() + 60_000, token);
  throw new DelayedError();
}
