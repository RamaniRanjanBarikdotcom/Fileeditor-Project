import { queueFairnessEnabled, queuePriority } from '@docconv/shared-types';
import type { PlatformSdk } from './contracts';

export async function productQueuePriority(sdk: PlatformSdk | undefined, orgId: string | null | undefined, product: string) {
  if (!queueFairnessEnabled()) return undefined;
  const rank = sdk && orgId ? await sdk.entitlements.limit(orgId, `${product}.priority`) : 0;
  return queuePriority(rank);
}
