export type ConversionQualityLevel = 'EXACT' | 'HIGH' | 'GOOD' | 'BEST_EFFORT';

interface ConversionQualityInput {
  sourceFormat: string;
  targetFormat: string;
  settingsJson?: unknown;
}

export function conversionQualityLevel(job: ConversionQualityInput): ConversionQualityLevel {
  const source = job.sourceFormat.toLowerCase();
  const target = job.targetFormat.toLowerCase();
  const settings = job.settingsJson;
  const fidelity = settings && typeof settings === 'object' && 'pdfFidelityMode' in settings
    ? settings.pdfFidelityMode
    : undefined;

  if (target === 'xlsx' && source === 'pdf') return 'BEST_EFFORT';
  if (target !== 'docx') return 'HIGH';
  if (source === 'pdf') {
    if (fidelity === 'visual') return 'HIGH';
    return 'BEST_EFFORT';
  }
  if (source === 'url' || ['png', 'jpeg', 'jpg', 'tif', 'tiff', 'webp'].includes(source)) {
    return 'BEST_EFFORT';
  }
  return 'HIGH';
}
