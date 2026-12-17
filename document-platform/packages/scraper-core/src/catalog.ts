/**
 * The master plan inventory (MASTER_PLAN.md §24): 15 primary engines (E) and
 * 12 supporting modules (S). This is a status catalogue, not a registry: no
 * entry here is executable, and the planner only selects registered engines.
 */
export type CatalogStatus = 'planned' | 'partial' | 'implemented';

export interface CatalogEntry {
  id: string;
  name: string;
  phase: string;
  status: CatalogStatus;
  /** What exists today when the status is not `planned`. */
  scope?: string;
}

export const SCRAPER_CATALOG: readonly CatalogEntry[] = [
  { id: 'E01', name: 'HTTP acquisition', phase: '02', status: 'partial',
    scope: 'PLAN K crawler fetches through the isolated egress service (text/html, 512 KiB, no redirects followed by egress).' },
  { id: 'E02', name: 'Headless browser', phase: '03', status: 'planned' },
  { id: 'E03', name: 'Headed browser', phase: '03/06', status: 'planned' },
  { id: 'E04', name: 'API engine', phase: '07', status: 'planned' },
  { id: 'E05', name: 'HTML/DOM', phase: '02', status: 'partial', scope: 'PLAN K extracts the page <title> and same-origin links only.' },
  { id: 'E06', name: 'Structured data', phase: '02', status: 'planned' },
  { id: 'E07', name: 'Visual builder', phase: '06', status: 'planned' },
  { id: 'E08', name: 'Crawler', phase: '04', status: 'partial',
    scope: 'PLAN K bounded same-origin breadth-first crawl with robots.txt; no durable frontier, sitemap or pagination.' },
  { id: 'E09', name: 'Social adapters', phase: '07/08', status: 'planned' },
  { id: 'E10', name: 'Document engine', phase: '09', status: 'planned' },
  { id: 'E11', name: 'Feed engine', phase: '07', status: 'planned' },
  { id: 'E12', name: 'Import engine', phase: '08/09', status: 'planned' },
  { id: 'E13', name: 'Local AI', phase: '09', status: 'planned' },
  { id: 'E14', name: 'OCR/vision', phase: '09', status: 'planned' },
  { id: 'E15', name: 'Verification', phase: '05', status: 'planned' },
  { id: 'S01', name: 'Target intelligence', phase: '01/02', status: 'partial',
    scope: 'Deterministic classification from known hosts, URL patterns, extensions and permitted content types; no network access.' },
  { id: 'S02', name: 'Orchestration', phase: '03/04', status: 'planned' },
  { id: 'S03', name: 'Smart routing', phase: '03', status: 'partial',
    scope: 'Deterministic planner selects among registered engines; no HTTP-to-browser fallback.' },
  { id: 'S04', name: 'Page readiness', phase: '03', status: 'planned' },
  { id: 'S05', name: 'Pagination', phase: '04', status: 'planned' },
  { id: 'S06', name: 'Data fusion', phase: '05', status: 'planned' },
  { id: 'S07', name: 'Normalization', phase: '05', status: 'planned' },
  { id: 'S08', name: 'Deduplication', phase: '04/05', status: 'planned' },
  { id: 'S09', name: 'Self-healing', phase: '10', status: 'planned' },
  { id: 'S10', name: 'Automation', phase: '10', status: 'planned' },
  { id: 'S11', name: 'Security/policy', phase: '01 onward', status: 'partial',
    scope: 'URL, DNS, redirect, port and size policy at connection time (url-security), isolated egress, access policy and budgets.' },
  { id: 'S12', name: 'Resource/recovery', phase: '03/04', status: 'partial',
    scope: 'Per-job budgets, deadlines, cancellation signal and queue recovery of stranded jobs; no checkpoint/resume.' },
];
