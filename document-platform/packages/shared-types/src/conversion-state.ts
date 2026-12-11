const transitions = {
  QUEUED: ['PROCESSING', 'OUTPUT_VALIDATION'],
  PROCESSING: ['QUEUED'],
  OUTPUT_VALIDATION: ['PROCESSING'],
  COMPLETED: ['OUTPUT_VALIDATION'],
  FAILED: ['QUEUED', 'PROCESSING', 'OUTPUT_VALIDATION'],
  CANCELLED: ['CREATED', 'UPLOADING', 'UPLOADED', 'SCANNING', 'VALIDATING', 'QUEUED', 'PROCESSING', 'OUTPUT_VALIDATION'],
  EXPIRED: ['QUEUED'],
} as const;

export function conversionPreviousStates(target: keyof typeof transitions) {
  return [...transitions[target]];
}

export const CONVERSION_PROGRESS_CHANNEL = 'conversion:progress';
