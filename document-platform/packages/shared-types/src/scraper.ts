export const SCRAPER_POLICY_VERSION = 'public-crawl-v1';
export const SCRAPER_PAGE_CAP = 50;
export const SCRAPER_EXPORT_FORMATS = ['csv', 'json', 'xlsx'] as const;
export type ScraperExportFormat = typeof SCRAPER_EXPORT_FORMATS[number];

export function scraperExportKey(orgId: string, jobId: string, format: ScraperExportFormat) {
  return `scraper/${encodeURIComponent(orgId)}/${encodeURIComponent(jobId)}/pages.${format}`;
}

/** Job modes: a crawl (PLAN K) or a one-page extraction through the static pipeline. */
export const SCRAPER_JOB_MODES = ['crawl', 'extract'] as const;
export type ScraperJobMode = typeof SCRAPER_JOB_MODES[number];

/** Every object a job stores lives under this prefix (deleted by the retention sweep). */
export function scraperJobPrefix(orgId: string, jobId: string) {
  return `scraper/${encodeURIComponent(orgId)}/${encodeURIComponent(jobId)}/`;
}

/** Extract mode: the result shown in the preview (records, evidence, diagnostics; no page content). */
export function scraperResultKey(orgId: string, jobId: string) {
  return `${scraperJobPrefix(orgId, jobId)}result.json`;
}

/** Extract mode: the acquired page artifact, kept for the retention period so it can be re-read without fetching. */
export function scraperArtifactKey(orgId: string, jobId: string) {
  return `${scraperJobPrefix(orgId, jobId)}artifact.json`;
}

/** Hours a job's objects are kept before the sweep deletes them. */
export const SCRAPER_RETENTION_HOURS = 24;
