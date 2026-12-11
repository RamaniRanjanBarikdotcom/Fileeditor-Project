import type { ConversionQualityLevel } from '@docconv/shared-types';

export function ConversionQualityWarning({ qualityLevel }: { qualityLevel?: ConversionQualityLevel }) {
  if (qualityLevel !== 'BEST_EFFORT') return null;
  return (
    <p role="status" className="mx-auto mt-3 max-w-lg rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
      Best-effort conversion. Review the output for missing content or changes to layout and formatting.
    </p>
  );
}
