type UploadTier = 'FREE' | 'PRO' | 'BUSINESS' | null;
type Environment = Record<string, string | undefined>;
const MEBIBYTE = 1024 * 1024;

function limit(value: string | undefined, fallback: number) {
  const bytes = Number(value);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : fallback;
}

export function uploadLimit(tier: UploadTier, env: Environment): number {
  const tierLimit = tier === null
    ? limit(env.MAX_ANONYMOUS_UPLOAD_SIZE_BYTES, 20 * MEBIBYTE)
    : tier === 'FREE'
      ? limit(env.MAX_FREE_UPLOAD_SIZE_BYTES, 25 * MEBIBYTE)
      : limit(env.MAX_PAID_UPLOAD_SIZE_BYTES, 100 * MEBIBYTE);
  return Math.min(
    tierLimit,
    limit(env.MAX_UPLOAD_SIZE_BYTES, 250 * MEBIBYTE),
    limit(env.MAX_TRANSPORT_UPLOAD_SIZE_BYTES, 250 * MEBIBYTE),
  );
}

export function urlDownloadLimit(settings: unknown, env: Environment): number {
  const selected = settings && typeof settings === 'object' && 'urlMaxBytes' in settings
    ? Number(settings.urlMaxBytes)
    : 0;
  const cap = Number.isSafeInteger(selected) && selected > 0 ? selected : uploadLimit(null, env);
  return Math.min(cap, limit(env.URL_MAX_DOWNLOAD_BYTES, cap));
}
