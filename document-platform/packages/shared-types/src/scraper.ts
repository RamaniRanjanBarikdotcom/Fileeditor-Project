export const SCRAPER_POLICY_VERSION = 'public-crawl-v1';
export const SCRAPER_PAGE_CAP = 50;
export const SCRAPER_EXPORT_FORMATS = ['csv', 'json', 'xlsx'] as const;
export type ScraperExportFormat = typeof SCRAPER_EXPORT_FORMATS[number];

export function scraperExportKey(orgId: string, jobId: string, format: ScraperExportFormat) {
  return `scraper/${encodeURIComponent(orgId)}/${encodeURIComponent(jobId)}/pages.${format}`;
}
