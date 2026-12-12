import { ServiceUnavailableException } from '@nestjs/common';
import { positiveAmount, type PlatformSdk } from './contracts';

export async function chargePlatformCredits(
  sdk: PlatformSdk | undefined,
  enabled: boolean,
  orgId: string,
  action: string,
  operationId: string,
  amount: number,
): Promise<void> {
  if (!enabled) return;
  if (!sdk) throw new ServiceUnavailableException('Platform credits are unavailable.');
  positiveAmount(amount);
  await sdk.credits.consume(orgId, amount, action, `${action}:${orgId}:${operationId}`);
}
