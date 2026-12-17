import type { ExtractionRequest, ExtractionWarning, PageArtifact } from '@docconv/scraper-core';
import type { RecordBuilder } from '../builder';
import type { CheerioAPI } from '../dom';
import type { ExtractionLimits } from '../limits';

/** Shared state of one HTML extraction run. */
export interface HtmlContext {
  $: CheerioAPI;
  artifact: PageArtifact;
  request: ExtractionRequest;
  baseUrl: string;
  pageHost: string;
  limits: ExtractionLimits;
  builder: RecordBuilder;
  warnings: ExtractionWarning[];
}

export function warn(context: Pick<HtmlContext, 'warnings'>, code: string, message: string): void {
  if (context.warnings.length >= 100 || context.warnings.some((warning) => warning.code === code && warning.message === message)) return;
  context.warnings.push({ code, message: message.slice(0, 300) });
}
