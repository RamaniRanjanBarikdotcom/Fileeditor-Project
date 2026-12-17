import { z } from 'zod';

/**
 * Granular engine capabilities. A capability is only "available" when a
 * registered engine declares it; the planned phase is informational.
 */
export const ENGINE_CAPABILITIES = [
  'http-acquisition',
  'static-html-extraction',
  'dynamic-rendering',
  'headless-browser',
  'headed-browser',
  'javascript-execution',
  'structured-data-extraction',
  'link-discovery',
  'pagination',
  'infinite-scroll',
  'authorized-session',
  'network-response-observation',
  'screenshot-capture',
  'document-extraction',
  'ocr',
  'local-ai',
  'social-extraction',
  'feed-extraction',
  'archive-import',
  'source-evidence',
] as const;

export const engineCapabilitySchema = z.enum(ENGINE_CAPABILITIES);
export type EngineCapability = z.infer<typeof engineCapabilitySchema>;

/** Master plan phase in which each capability is scheduled (MASTER_PLAN.md §24). */
export const CAPABILITY_PLANNED_PHASE: Readonly<Record<EngineCapability, string>> = {
  'http-acquisition': '02',
  'static-html-extraction': '02',
  'dynamic-rendering': '03',
  'headless-browser': '03',
  'headed-browser': '03/06',
  'javascript-execution': '03',
  'structured-data-extraction': '02',
  'link-discovery': '04',
  pagination: '04',
  'infinite-scroll': '04',
  'authorized-session': '08',
  'network-response-observation': '03',
  'screenshot-capture': '03',
  'document-extraction': '09',
  ocr: '09',
  'local-ai': '09',
  'social-extraction': '07/08',
  'feed-extraction': '07',
  'archive-import': '08/09',
  'source-evidence': '05',
};
