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
type Extraction = {
  job: { id: string; url: string; outcome: string | null };
  result: {
    outcome: string; records: ResultRecord[]; evidence: Evidence[]; warnings: Array<{ code: string; message: string }>;
    rendering?: { assessment: string; recommendation: string; signals: Array<{ code: string; detail: string }>; missingRequiredFields: string[] };
    discoveredFields?: Discovered[];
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
    const options = mode === 'extract'
      ? { mode, extraction: { ...(fields.length && { fields: fields.map(fieldDefinition) }),
        ...(fields.length && recordSelector.trim() && { recordSelector: recordSelector.trim() }) } }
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
        <form onSubmit={start} className="grid gap-3">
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
          </>}
          <p>{mode === 'extract' ? 'The extraction' : 'The crawl'} reserves {pages * policy.creditsPerPage} credits before starting.</p>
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
              {job.mode !== 'extract' && job.pageCount != null ? ` · ${job.pageCount} pages` : ''}{job.errorCode ? ` · ${job.errorCode}` : ''}</p>
            {job.status === 'complete' && <div className="flex gap-2">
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
