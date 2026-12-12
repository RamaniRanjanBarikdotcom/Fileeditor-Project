import { createHash } from 'node:crypto';
import { normalizeConversionOptions } from '@docconv/shared-types';

export function anonymousFileCacheKey(input: {
  anonId: string; slug: string; target: string; filename?: string; body?: Buffer;
  settings?: Record<string, unknown>; password?: string;
}): string | undefined {
  if (!input.body || !input.filename || input.password) return undefined;
  const normalized = normalizeConversionOptions(input.settings);
  const options = Object.entries(normalized).sort(([left], [right]) => left.localeCompare(right));
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([input.anonId, input.slug, input.target, input.filename, options]))
    .update(input.body)
    .digest('hex');
  return `tools:anonymous-file-cache:v1:${fingerprint}`;
}
