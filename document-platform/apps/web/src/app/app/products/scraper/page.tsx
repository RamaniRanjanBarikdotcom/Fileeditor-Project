'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchApi } from '../../../../lib/api';

type Policy = { version?: string; policy: string; accepted: boolean; pageCap: number; creditsPerPage: number };
type Mode = 'crawl' | 'extract';
type Job = { id: string; url: string; status: string; mode?: Mode; outcome?: string | null; pageCount: number | null; errorCode: string | null };
type SourceKind = 'css' | 'json-path' | 'meta';
type FieldRow = { key: string; kind: SourceKind; locator: string; extract: string; attribute: string; multiple: boolean; required: boolean };
type RecordField = { value: unknown; status: string; evidenceIds: string[] };
type ResultRecord = { id: string; group?: string; entityType?: string; parentId?: string; fields: Record<string, RecordField> };
type Evidence = { id: string; method: string; locator?: string; engineId: string; note?: string };
type Discovered = { key: string; label: string; source: string; reason: string; sample: string;
  suggested?: { key: string; type: string; source?: { kind: SourceKind; selector?: string; path?: string; name?: string; extract?: string; attribute?: string } } };
type Acquisition = 'auto' | 'static' | 'browser';
type StepType = 'wait-for' | 'scroll' | 'infinite-scroll' | 'load-more' | 'paginate' | 'expand' | 'select';
type StepRow = { type: StepType; selector: string; recordSelector: string; value: string; limit: number };
type Rendering = {
  provider: string; headless: boolean; durationMs: number;
  readiness: { ready: boolean; basis: string; waitedMs: number };
  network: { requests: number; bytes: number; redirects: number; blocked: Record<string, number> };
  snapshot: { truncated: boolean; framesInlined: number; shadowRoots: number; observedResponses: number; collectedRecords: number };
  actions: Array<{ type: string; status: string; steps: number; stopReason: string; records?: number }>;
  screenshot: boolean;
};
type Extraction = {
  job: { id: string; url: string; outcome: string | null };
  result: {
    outcome: string; records: ResultRecord[]; evidence: Evidence[]; warnings: Array<{ code: string; message: string }>;
    rendering?: { assessment: string; recommendation: string; signals: Array<{ code: string; detail: string }>; missingRequiredFields: string[] };
    discoveredFields?: Discovered[];
    routing?: { mode: Acquisition; escalated: boolean; reason: string; attempts: Array<{ engineId: string; outcome: string; used: boolean }> };
    artifacts?: Array<{ acquisitionEngineId: string; rendering?: Rendering }>;
  };
};

const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900';
const READ_AS: Array<[string, string]> = [['text', 'Text'], ['attribute', 'Attribute'], ['html', 'HTML'], ['link', 'Link'], ['image', 'Image'],
  ['number', 'Number'], ['boolean', 'Present or not']];
const ASSESSMENTS: Record<string, string> = {
  'static-complete': 'Everything requested was found in the page as served.',
  'static-partial': 'Some requested values were not found in the page as served.',
  'dynamic-recommended': 'The page seems to build its content in the browser; a browser-based extraction may find more.',
  unsupported: 'This content type cannot be read yet.',
  restricted: 'The site restricts access to this page.',
  failed: 'The extraction did not finish.',
};
const RECORDS_SHOWN = 20;
const ACQUISITION_NAMES: Record<Acquisition, string> = { auto: 'Automatic', static: 'Static HTTP', browser: 'Headless browser' };
/** Each step's limits, as the scraper contract bounds them. */
const STEPS: Record<StepType, { label: string; selector?: string; records?: 'required' | 'optional'; value?: boolean; limit?: [string, number, number, number] }> = {
  'wait-for': { label: 'Wait for an element', selector: 'Element to wait for' },
  scroll: { label: 'Scroll down', limit: ['Scrolls', 1, 20, 5] },
  'infinite-scroll': { label: 'Scroll a list that loads as you scroll', records: 'required', limit: ['Scrolls', 1, 30, 10] },
  'load-more': { label: 'Click a "load more" button', selector: 'Button', records: 'optional', limit: ['Clicks', 1, 20, 5] },
  paginate: { label: 'Follow "next page" links', selector: 'Next link', records: 'required', limit: ['Pages', 2, 10, 5] },
  expand: { label: 'Open collapsed sections', selector: 'Sections or toggles', limit: ['Sections', 1, 20, 10] },
  select: { label: 'Choose an option (for example a size)', selector: 'Dropdown', value: true },
};
/**
 * How a browser step ended: a heading and, where it adds something, why. A reason this page
 * does not know falls back to the step's status alone, never to a repeat of it.
 */
const STEP_ENDINGS: Record<string, [string, string?]> = {
  'selector-ready': ['Completed', 'the element appeared'], timeout: ['Timed out', 'the element did not appear in time'],
  'end-of-page': ['Completed', 'the end of the page was reached'], 'end-marker': ['Completed', 'the end marker appeared'],
  'no-new-records': ['Completed', 'no additional records appeared'], 'control-gone': ['Completed', 'the button disappeared'],
  'no-next-page': ['Completed', 'there was no next page'], 'no-progress': ['Completed', 'the next page did not change'],
  expanded: ['Completed'], 'nothing-to-expand': ['Completed', 'there was nothing to open'], selected: ['Completed'],
  'step-limit': ['Stopped at its limit'], 'click-limit': ['Stopped at its limit'], 'page-limit': ['Stopped at its limit'],
  'control-refused': ['Refused', 'the control may buy, sign in, send or submit'],
  deadline: ['Timed out', 'the job\'s time limit was reached'], cancelled: ['Cancelled'],
  'action-error': ['Failed', 'the page did not respond to the step'],
};
const STEP_STATUSES: Record<string, string> = { done: 'Completed', stopped: 'Stopped early', refused: 'Refused', failed: 'Failed' };

function stepSummary(action: { status: string; steps: number; stopReason: string; records?: number }, unit?: string) {
  const [heading, detail] = STEP_ENDINGS[action.stopReason] ?? [STEP_STATUSES[action.status] ?? 'Ended'];
  const count = unit && action.steps > 0 ? ` after ${action.steps} ${action.steps === 1 ? unit.replace(/s$/, '') : unit}` : '';
  const records = action.records !== undefined ? `; ${action.records} ${action.records === 1 ? 'record' : 'records'}` : '';
  return `${heading}${count}${detail ? `: ${detail}` : ''}${records}.`;
}

/**
 * Why a job did not finish, in words. Jobs store the worker's codes (scraper-core
 * LEGACY_ERROR_CODES); an unknown code gets a general sentence, never the code itself.
 */
const TOO_LARGE = 'a size, request or time limit was reached';
const RESTRICTED = 'access to this page is restricted';
const UNAVAILABLE = 'the page reader is unavailable; try again later';
const JOB_ERRORS: Record<string, string> = {
  CANCELLED: 'cancelled', CRAWL_CANCELLED: 'cancelled', EXPIRED: 'expired', INSUFFICIENT_CREDITS: 'not enough credits',
  BANDWIDTH_BUDGET_REACHED: 'this month\'s bandwidth allowance is used up', BANDWIDTH_BUDGET_UNAVAILABLE: 'the bandwidth allowance could not be checked',
  REQUEST_BUDGET_REACHED: TOO_LARGE, RESPONSE_TOO_LARGE: TOO_LARGE, CONTENT_TOO_LARGE: TOO_LARGE, REDIRECT_LIMIT: TOO_LARGE,
  RESOURCE_LIMIT_EXCEEDED: TOO_LARGE,
  CRAWL_TIMEOUT: 'the job ran out of time', RENDER_TIMEOUT: 'the page took too long to render', UPSTREAM_TIMEOUT: 'the site took too long',
  ROBOTS_DENIED: 'the site\'s robots.txt does not allow it', ROBOTS_UNAVAILABLE: 'the site\'s robots.txt could not be read',
  BOT_CHALLENGE: 'the site asked for a human check; the scraper does not get past those',
  AUTHORIZATION_REQUIRED: 'the page needs a sign-in, which the scraper does not use', SITE_ACCESS_DENIED: 'the site refused access',
  SITE_RATE_LIMITED: 'the site asked to slow down', LEGALLY_UNAVAILABLE: 'the site says the page is unavailable for legal reasons',
  TARGET_RESTRICTED: RESTRICTED, REDIRECT_RESTRICTED: 'the page redirected to an address that is not allowed', POLICY_RESTRICTED: RESTRICTED,
  CONNECTOR_UNAVAILABLE: 'this site needs a connector that is not available yet', UNSAFE_DESTINATION: 'the address is not public',
  RESOURCE_NOT_FOUND: 'the page was not found', RESOURCE_GONE: 'the page no longer exists',
  UNSUPPORTED_CONTENT: 'this kind of page cannot be read', TARGET_UNSUPPORTED: 'this kind of page cannot be read',
  ENGINE_UNAVAILABLE: UNAVAILABLE, EGRESS_UNAVAILABLE: UNAVAILABLE, UPSTREAM_UNAVAILABLE: 'the site is unavailable',
  BROWSER_UNAVAILABLE: 'the headless browser is unavailable; try again later', BROWSER_BUSY: 'the headless browser is busy; try again later',
  BROWSER_CRASHED: 'the headless browser stopped while reading the page',
};
const jobError = (code: string) => JOB_ERRORS[code] ?? 'it could not finish';

const ATTEMPT_OUTCOMES: Record<string, string> = { success: 'complete', partial: 'partial', failed: 'failed', restricted: 'access restricted',
  unsupported: 'not readable', cancelled: 'cancelled' };

const emptyStep = (): StepRow => ({ type: 'scroll', selector: '', recordSelector: '', value: '', limit: 5 });

function stepDefinition(row: StepRow) {
  const limit = (min: number, max: number) => Math.min(max, Math.max(min, Math.floor(row.limit) || min));
  switch (row.type) {
    case 'wait-for': return { type: row.type, selector: row.selector };
    case 'scroll': return { type: row.type, steps: limit(1, 20) };
    case 'infinite-scroll': return { type: row.type, recordSelector: row.recordSelector, maxSteps: limit(1, 30) };
    case 'load-more': return { type: row.type, selector: row.selector, ...(row.recordSelector && { recordSelector: row.recordSelector }), maxClicks: limit(1, 20) };
    case 'paginate': return { type: row.type, nextSelector: row.selector, recordSelector: row.recordSelector, maxPages: limit(2, 10) };
    case 'expand': return { type: row.type, selector: row.selector, max: limit(1, 20) };
    case 'select': return { type: row.type, selector: row.selector, value: row.value };
  }
}
const GROUP_NAMES: Record<string, string> = {
  custom: 'Your fields', product: 'Products', 'product-group': 'Product groups', offer: 'Offers', 'aggregate-offer': 'Price ranges',
  rating: 'Ratings', review: 'Reviews', article: 'Articles', metadata: 'Page metadata', 'open-graph': 'Open Graph',
  'twitter-card': 'Twitter card', organization: 'Organizations', 'local-business': 'Local businesses', person: 'People',
  breadcrumb: 'Breadcrumbs', 'item-list': 'Lists', faq: 'Questions and answers', event: 'Events', 'web-page': 'Web page',
  table: 'Tables', heading: 'Headings', link: 'Links', image: 'Images', form: 'Forms', 'embedded-json': 'Embedded data',
};

const emptyField = (): FieldRow => ({ key: '', kind: 'css', locator: '', extract: 'text', attribute: '', multiple: false, required: false });

function fieldDefinition(row: FieldRow) {
  const source = row.kind === 'css'
    ? { kind: 'css', selector: row.locator, extract: row.extract, ...(row.extract === 'attribute' && { attribute: row.attribute }),
      ...(row.multiple && { multiple: true }) }
    : row.kind === 'json-path' ? { kind: 'json-path', path: row.locator } : { kind: 'meta', name: row.locator };
  const type = row.kind === 'css' && row.extract === 'number' ? 'number' : row.kind === 'css' && row.extract === 'boolean' ? 'boolean'
    : row.kind === 'css' && (row.extract === 'link' || row.extract === 'image') ? 'url' : 'string';
  return { key: row.key, type, required: row.required, source };
}

function shown(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 299)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object')) return shown(value.join(' | '));
  return shown(JSON.stringify(value));
}

export default function ScraperWorkspace() {
  const [policy, setPolicy] = useState<Policy>();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [mode, setMode] = useState<Mode>('crawl');
  const [limit, setLimit] = useState(5);
  const [fields, setFields] = useState<FieldRow[]>([]);
  const [recordSelector, setRecordSelector] = useState('');
  const [acquisition, setAcquisition] = useState<Acquisition>('auto');
  const [waitFor, setWaitFor] = useState('');
  const [readinessSeconds, setReadinessSeconds] = useState('');
  const [screenshot, setScreenshot] = useState(false);
  const [observeResponses, setObserveResponses] = useState(false);
  const [loadImages, setLoadImages] = useState(false);
  const [steps, setSteps] = useState<StepRow[]>([]);
  const [extraction, setExtraction] = useState<Extraction>();
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef<{ body: string; id: string } | null>(null);
  const refresh = useCallback(async () => {
    const result = await fetchApi<Job[]>('/scraper/jobs');
    if (result.success) setJobs(result.data ?? []);
  }, []);

  useEffect(() => {
    void fetchApi<Policy>('/scraper/policy').then((result) => {
      if (result.success) {
        setPolicy(result.data);
        void refresh();
      } else {
        setNotice(result.error?.message || 'Scraper is unavailable for this workspace.');
      }
    });
  }, [refresh]);

  const pages = mode === 'extract' ? 1 : limit;

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const url = String(new FormData(event.currentTarget).get('url')).trim();
    const browser = {
      ...(waitFor.trim() && { waitFor: waitFor.trim() }),
      ...(readinessSeconds && { readinessTimeoutMs: Math.round(Number(readinessSeconds) * 1000) }),
      ...(screenshot && { screenshot: true }), ...(observeResponses && { observeResponses: true }), ...(loadImages && { loadImages: true }),
      ...(steps.length && { actions: steps.map(stepDefinition) }),
    };
    const options = mode === 'extract'
      ? { mode, extraction: { ...(fields.length && { fields: fields.map(fieldDefinition) }),
        ...(fields.length && recordSelector.trim() && { recordSelector: recordSelector.trim() }),
        ...(acquisition !== 'auto' && { acquisition }),
        // Browser settings mean nothing to a static fetch, so they are only sent when a browser may be used.
        ...(acquisition !== 'static' && Object.keys(browser).length && { browser }) } }
      : {};
    const body = JSON.stringify({ url, maxPages: pages, ...options });
    // The same submission keeps its request ID, so a retry never queues (or charges) twice.
    if (!request.current || request.current.body !== body) request.current = { body, id: crypto.randomUUID() };
    setPending(true);
    const result = await fetchApi('/scraper/jobs', { method: 'POST',
      body: JSON.stringify({ url, maxPages: pages, requestId: request.current.id, ...options }) });
    if (result.success) {
      request.current = null;
      setNotice(mode === 'extract' ? 'Extraction queued.' : 'Crawl queued.');
      await refresh();
    } else {
      setNotice(result.error?.message || (mode === 'extract' ? 'The extraction could not be queued.' : 'The crawl could not be queued.'));
    }
    setPending(false);
  }

  async function accept() {
    if (!policy) return;
    setPending(true);
    const result = await fetchApi('/scraper/policy', { method: 'POST', body: JSON.stringify({ version: policy.policy }) });
    if (result.success) setPolicy({ ...policy, accepted: true });
    setNotice(result.success ? 'Workspace policy accepted.' : result.error?.message || 'The policy could not be accepted.');
    setPending(false);
  }

  async function download(id: string, format: string) {
    const result = await fetchApi<{ url: string }>(`/scraper/jobs/${encodeURIComponent(id)}/export/${format}`);
    if (result.success && result.data) window.location.assign(result.data.url);
    else setNotice(result.error?.message || 'This export is unavailable.');
  }

  async function showResult(id: string) {
    const result = await fetchApi<Extraction>(`/scraper/jobs/${encodeURIComponent(id)}/result`);
    if (result.success && result.data) setExtraction(result.data);
    else setNotice(result.error?.message || 'These results are unavailable.');
  }

  function updateField(index: number, change: Partial<FieldRow>) {
    setFields((rows) => rows.map((row, position) => (position === index ? { ...row, ...change } : row)));
  }

  function updateStep(index: number, change: Partial<StepRow>) {
    setSteps((rows) => rows.map((row, position) => (position === index ? { ...row, ...change } : row)));
  }

  function addSuggestion(field: Discovered) {
    const source = field.suggested?.source;
    if (!source) return;
    const locator = source.kind === 'css' ? source.selector ?? '' : source.kind === 'json-path' ? source.path ?? '' : source.name ?? '';
    setMode('extract');
    setFields((rows) => rows.some((row) => row.key === field.key) ? rows : [...rows, {
      ...emptyField(), key: field.key, kind: source.kind, locator,
      extract: source.extract ?? 'text', attribute: source.attribute ?? '' }]);
    setNotice(`Field ${field.key} added. Run the extraction again to read it.`);
  }

  const evidence = new Map((extraction?.result.evidence ?? []).map((item) => [item.id, item]));
  const groups = [...new Set((extraction?.result.records ?? []).map((record) => record.group ?? 'other'))];
  const routing = extraction?.result.routing;
  const rendered = extraction?.result.artifacts?.find((artifact) => artifact.rendering)?.rendering;
  const blocked = rendered ? Object.values(rendered.network.blocked).reduce((sum, count) => sum + count, 0) : 0;

  return (
    <section className="mx-auto max-w-3xl space-y-6 p-6 text-slate-900 dark:text-slate-100">
      <h1 className="text-3xl font-bold">Scraper</h1>
      {notice && <p role="status">{notice}</p>}
      {policy && !policy.accepted && (
        <form onSubmit={(event) => { event.preventDefault(); void accept(); }} className="grid gap-3">
          <p>Only crawl public pages you have permission to collect. The crawler follows robots.txt and stops at challenges.</p>
          <label><input type="checkbox" required /> I accept the workspace crawl policy and confirm I have permission.</label>
          <button disabled={pending} className={control}>Accept policy</button>
        </form>
      )}
      {policy?.accepted && (
        <form onSubmit={start} className="grid gap-3 [&_input:not([type=checkbox])]:w-full [&_select]:w-full">
          <label className="grid gap-1">Job<select value={mode} onChange={(event) => setMode(event.target.value as Mode)} className={control}>
            <option value="crawl">Crawl a site (page titles)</option>
            <option value="extract">Extract one page (fields, structured data, tables)</option>
          </select></label>
          <label className="grid gap-1">{mode === 'extract' ? 'Page URL' : 'Starting page URL'}
            <input type="url" name="url" required className={control} /></label>
          {mode === 'crawl' && <label className="grid gap-1">Maximum pages<input type="number" min="1" max={policy.pageCap} value={limit}
            onChange={(event) => setLimit(Number(event.target.value))} required className={control} /></label>}
          {mode === 'extract' && <>
            <p>Without fields, the page&apos;s metadata, structured data, main content, tables, links and images are read, and suggested fields are listed.</p>
            {fields.map((row, index) => (
              <div key={index} className="grid gap-3 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
                <label className="grid gap-1">Field name<input value={row.key} required pattern="[a-z][a-z0-9_]{0,63}"
                  title="Lowercase letters, digits and underscores, starting with a letter"
                  onChange={(event) => updateField(index, { key: event.target.value })} className={control} /></label>
                <label className="grid gap-1">Source<select value={row.kind} onChange={(event) => updateField(index, { kind: event.target.value as SourceKind })} className={control}>
                  <option value="css">CSS selector</option><option value="json-path">JSON path (structured data)</option><option value="meta">Meta tag name</option>
                </select></label>
                <label className="grid gap-1">{row.kind === 'css' ? 'CSS selector' : row.kind === 'json-path' ? 'JSON path' : 'Meta tag name'}
                  <input value={row.locator} required maxLength={512} placeholder={row.kind === 'css' ? '.price' : row.kind === 'json-path' ? '$.offers.price' : 'og:title'}
                    onChange={(event) => updateField(index, { locator: event.target.value })} className={control} /></label>
                {row.kind === 'css' && <>
                  <label className="grid gap-1">Read<select value={row.extract} onChange={(event) => updateField(index, { extract: event.target.value })} className={control}>
                    {READ_AS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select></label>
                  {row.extract === 'attribute' && <label className="grid gap-1">Attribute name<input value={row.attribute} required pattern="[A-Za-z_:][\w:.\-]{0,63}"
                    onChange={(event) => updateField(index, { attribute: event.target.value })} className={control} /></label>}
                  <label><input type="checkbox" checked={row.multiple} onChange={(event) => updateField(index, { multiple: event.target.checked })} /> Every match, not only the first</label>
                </>}
                <label><input type="checkbox" checked={row.required} onChange={(event) => updateField(index, { required: event.target.checked })} /> Required</label>
                <button type="button" className={control} onClick={() => setFields((rows) => rows.filter((_row, position) => position !== index))}>Remove field</button>
              </div>
            ))}
            <button type="button" disabled={fields.length >= 50} className={control} onClick={() => setFields((rows) => [...rows, emptyField()])}>Add field</button>
            {fields.some((row) => row.kind === 'css') && <label className="grid gap-1">Repeated item selector (optional: one record per match)
              <input value={recordSelector} maxLength={512} placeholder=".product-card" onChange={(event) => setRecordSelector(event.target.value)} className={control} /></label>}
            <label className="grid gap-1">Page loading<select value={acquisition} onChange={(event) => setAcquisition(event.target.value as Acquisition)} className={control}>
              <option value="auto">Automatic (a browser only when the page needs one)</option>
              <option value="static">Static HTTP (never run the page&apos;s scripts)</option>
              <option value="browser">Headless browser (always render the page)</option>
            </select></label>
            {acquisition !== 'static' && <details>
              <summary className="cursor-pointer font-semibold">Advanced browser settings</summary>
              <div className="mt-3 grid gap-3">
                <p className="text-sm">Used only when the page is rendered. Every step is limited and stops by itself; buttons that buy, sign in or submit are never clicked.</p>
                <label className="grid gap-1">Wait for this element before reading (optional)
                  <input value={waitFor} maxLength={512} placeholder=".price" onChange={(event) => setWaitFor(event.target.value)} className={control} /></label>
                <label className="grid gap-1">Longest wait for the page to settle, in seconds (optional)
                  <input type="number" min="1" max="30" value={readinessSeconds} onChange={(event) => setReadinessSeconds(event.target.value)} className={control} /></label>
                <label><input type="checkbox" checked={screenshot} onChange={(event) => setScreenshot(event.target.checked)} /> Keep a screenshot of the visible page</label>
                <label><input type="checkbox" checked={observeResponses} onChange={(event) => setObserveResponses(event.target.checked)} /> Also read the page&apos;s own data responses (JSON)</label>
                <label><input type="checkbox" checked={loadImages} onChange={(event) => setLoadImages(event.target.checked)} /> Load images</label>
                {steps.map((row, index) => {
                  const step = STEPS[row.type];
                  return <div key={index} className="grid gap-3 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
                    <label className="grid gap-1">Step {index + 1}<select value={row.type}
                      onChange={(event) => { const type = event.target.value as StepType; updateStep(index, { type, limit: STEPS[type].limit?.[3] ?? 1 }); }} className={control}>
                      {Object.entries(STEPS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
                    </select></label>
                    {step.selector && <label className="grid gap-1">{step.selector} (CSS selector)
                      <input value={row.selector} required maxLength={512} onChange={(event) => updateStep(index, { selector: event.target.value })} className={control} /></label>}
                    {step.records && <label className="grid gap-1">Repeated item selector{step.records === 'optional' ? ' (optional: stop when nothing new appears)' : ''}
                      <input value={row.recordSelector} required={step.records === 'required'} maxLength={512} placeholder=".product-card"
                        onChange={(event) => updateStep(index, { recordSelector: event.target.value })} className={control} /></label>}
                    {step.value && <label className="grid gap-1">Option value
                      <input value={row.value} required maxLength={200} onChange={(event) => updateStep(index, { value: event.target.value })} className={control} /></label>}
                    {step.limit && <label className="grid gap-1">{step.limit[0]} (at most {step.limit[2]})
                      <input type="number" min={step.limit[1]} max={step.limit[2]} value={row.limit} required
                        onChange={(event) => updateStep(index, { limit: Number(event.target.value) })} className={control} /></label>}
                    <button type="button" className={control} onClick={() => setSteps((rows) => rows.filter((_row, position) => position !== index))}>Remove step</button>
                  </div>;
                })}
                <button type="button" disabled={steps.length >= 10} className={control} onClick={() => setSteps((rows) => [...rows, emptyStep()])}>Add step</button>
              </div>
            </details>}
          </>}
          <p>{mode === 'extract' ? 'The extraction' : 'The crawl'} reserves {pages * policy.creditsPerPage} {pages * policy.creditsPerPage === 1 ? 'credit' : 'credits'} before starting.</p>
          <button disabled={pending} className={control}>{mode === 'extract' ? 'Extract page' : 'Start crawl'}</button>
        </form>
      )}
      {extraction && <div className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="font-semibold">Extraction results</h2>
          <button className={control} onClick={() => setExtraction(undefined)}>Close results</button></div>
        <p className="break-all">{extraction.job.url}</p>
        <p>{extraction.result.outcome === 'success' ? 'Complete' : 'Partial'} · {extraction.result.records.length} records
          {extraction.result.rendering ? ` · ${ASSESSMENTS[extraction.result.rendering.assessment] ?? extraction.result.rendering.assessment}` : ''}</p>
        {!!extraction.result.rendering?.missingRequiredFields.length && <p>Not found: {extraction.result.rendering.missingRequiredFields.join(', ')}</p>}
        <div className="flex gap-2">{['csv', 'json', 'xlsx'].map((format) => (
          <button key={format} className={control} onClick={() => void download(extraction.job.id, format)}>{format.toUpperCase()}</button>
        ))}</div>
        {!!extraction.result.warnings.length && <section><h3 className="font-semibold">Notes</h3><ul className="text-sm">
          {extraction.result.warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}
        </ul></section>}
        {routing && <section><h3 className="font-semibold">How the page was read</h3><ul className="text-sm">
          <li>Page loading: {ACQUISITION_NAMES[routing.mode] ?? 'Automatic'}. {routing.reason}</li>
          {routing.attempts.length > 1 && <li>Attempts: {routing.attempts.map((attempt) => `${attempt.engineId === 'browser-chromium' ? 'headless browser' : 'static HTTP'} ${ATTEMPT_OUTCOMES[attempt.outcome] ?? 'ended'}${attempt.used ? ' (used)' : ''}`).join(' · ')}</li>}
          {rendered && <>
            <li>Rendered {rendered.headless ? 'in the headless browser' : 'in a visible browser window (local development)'} in {Math.round(rendered.durationMs / 100) / 10} s; {rendered.readiness.ready
              ? `ready after ${Math.round(rendered.readiness.waitedMs / 100) / 10} s` : 'read before the page settled'}.</li>
            <li>{rendered.network.requests} {rendered.network.requests === 1 ? 'request' : 'requests'}, {rendered.network.bytes < 1024 ? '< 1' : Math.round(rendered.network.bytes / 1024)} KB{rendered.network.redirects ? `, ${rendered.network.redirects} redirects` : ''}{blocked ? `; ${blocked} blocked by the scraper's network rules` : ''}.</li>
            {(rendered.snapshot.framesInlined > 0 || rendered.snapshot.shadowRoots > 0 || rendered.snapshot.observedResponses > 0) && <li>
              Also read: {rendered.snapshot.framesInlined} frames, {rendered.snapshot.shadowRoots} shadow sections, {rendered.snapshot.observedResponses} data responses.</li>}
            {rendered.actions.map((action, index) => {
              const step = STEPS[action.type as StepType];
              const unit = step?.limit?.[0].toLowerCase();
              return <li key={index}>Step {index + 1} ({step?.label ?? 'browser step'}): {stepSummary(action, unit)}</li>;
            })}
            {rendered.screenshot && <li>A screenshot was kept with this job for the retention period.</li>}
          </>}
        </ul></section>}
        {groups.map((group) => {
          const records = extraction.result.records.filter((record) => (record.group ?? 'other') === group);
          return <section key={group} className="space-y-2"><h3 className="font-semibold">{GROUP_NAMES[group] ?? group} ({records.length})</h3>
            {records.slice(0, RECORDS_SHOWN).map((record) => (
              <article key={record.id} className="space-y-2 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
                {(record.entityType || record.parentId) && <p className="text-sm">{record.entityType}{record.parentId ? ` · part of ${record.parentId}` : ''}</p>}
                <ul className="text-sm">{Object.entries(record.fields).map(([key, field]) => {
                  const source = evidence.get(field.evidenceIds[0] ?? '');
                  return <li key={key} className="break-words">{key}: {field.status === 'missing' ? 'not found' : shown(field.value)}
                    {field.status !== 'observed' ? ` · ${field.status}` : ''}{source ? ` · ${source.method}${source.locator ? ` ${source.locator}` : ''}` : ''}</li>;
                })}</ul>
              </article>
            ))}
            {records.length > RECORDS_SHOWN && <p className="text-sm">{records.length - RECORDS_SHOWN} more in the downloads.</p>}
          </section>;
        })}
        {!!extraction.result.discoveredFields?.length && <section className="space-y-2"><h3 className="font-semibold">Suggested fields</h3>
          <ul className="space-y-2 text-sm">{extraction.result.discoveredFields.map((field) => (
            <li key={`${field.key}-${field.source}`} className="flex flex-wrap items-center gap-2">
              <span className="break-all">{field.label} · {shown(field.sample)} · {field.reason}</span>
              {field.suggested?.source && <button type="button" className={control} onClick={() => addSuggestion(field)}>Add {field.key}</button>}
            </li>
          ))}</ul>
        </section>}
      </div>}
      {policy && !!jobs.length && <div className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="font-semibold">Recent jobs</h2>
          <button className={control} onClick={() => void refresh()}>Refresh</button></div>
        {jobs.map((job) => (
          <article key={job.id} className="space-y-2 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
            <p className="break-all">{job.url}</p>
            <p>{job.mode === 'extract' ? 'Extraction' : 'Crawl'} · {job.status}{job.outcome === 'partial' ? ' (partial)' : ''}
              {job.mode !== 'extract' && job.pageCount != null ? ` · ${job.pageCount} pages` : ''}{job.errorCode ? ` · ${jobError(job.errorCode)}` : ''}</p>
            {job.status === 'complete' && <div className="flex flex-wrap gap-2">
              {job.mode === 'extract' && <button className={control} onClick={() => void showResult(job.id)}>Show results</button>}
              {['csv', 'json', 'xlsx'].map((format) => (
                <button key={format} className={control} onClick={() => void download(job.id, format)}>{format.toUpperCase()}</button>
              ))}</div>}
          </article>
        ))}
      </div>}
    </section>
  );
}
