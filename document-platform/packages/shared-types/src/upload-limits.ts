type UploadTier = 'FREE' | 'PRO' | 'BUSINESS' | null;
type UploadCapability = 'anonymous' | 'standard' | 'expanded';
type Environment = Record<string, string | undefined>;
const MEBIBYTE = 1024 * 1024;

const UPLOAD_CAPS: Record<UploadCapability, [string, number]> = {
  anonymous: ['MAX_ANONYMOUS_UPLOAD_SIZE_BYTES', 20],
  standard: ['MAX_FREE_UPLOAD_SIZE_BYTES', 25],
  expanded: ['MAX_PAID_UPLOAD_SIZE_BYTES', 100],
};

function limit(value: string | undefined, fallback: number) {
  const bytes = Number(value);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : fallback;
}

export function uploadLimitForCapability(capability: UploadCapability, env: Environment, entitlementBytes = Infinity): number {
  const [variable, defaultMb] = UPLOAD_CAPS[capability];
  return Math.min(
    entitlementBytes,
    limit(env[variable], defaultMb * MEBIBYTE),
    limit(env.MAX_UPLOAD_SIZE_BYTES, 250 * MEBIBYTE),
    limit(env.MAX_TRANSPORT_UPLOAD_SIZE_BYTES, 250 * MEBIBYTE),
  );
}

/** Compatibility for external callers still passing the original tier enum. */
export function uploadLimit(tier: UploadTier, env: Environment): number {
  const capabilities = { FREE: 'standard', PRO: 'expanded', BUSINESS: 'expanded' } as const;
  return uploadLimitForCapability(tier ? capabilities[tier] : 'anonymous', env);
}

export function urlDownloadLimit(settings: unknown, env: Environment): number {
  const selected = settings && typeof settings === 'object' && 'urlMaxBytes' in settings
    ? Number(settings.urlMaxBytes)
    : 0;
  const cap = Number.isSafeInteger(selected) && selected > 0 ? selected : uploadLimitForCapability('anonymous', env);
  return Math.min(cap, limit(env.URL_MAX_DOWNLOAD_BYTES, cap));
}
