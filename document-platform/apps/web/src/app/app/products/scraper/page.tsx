'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchApi } from '../../../../lib/api';

type Policy = { version?: string; policy: string; accepted: boolean; pageCap: number; creditsPerPage: number };
type Crawl = { id: string; url: string; status: string; pageCount: number | null; errorCode: string | null };
const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900';

export default function ScraperWorkspace() {
  const [policy, setPolicy] = useState<Policy>();
  const [jobs, setJobs] = useState<Crawl[]>([]);
  const [limit, setLimit] = useState(5);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef<{ url: string; limit: number; id: string } | null>(null);
  const refresh = useCallback(async () => {
    const result = await fetchApi<Crawl[]>('/scraper/jobs');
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

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const url = String(new FormData(event.currentTarget).get('url')).trim();
    if (!request.current || request.current.url !== url || request.current.limit !== limit) {
      request.current = { url, limit, id: crypto.randomUUID() };
    }
    setPending(true);
    const result = await fetchApi('/scraper/jobs', { method: 'POST',
      body: JSON.stringify({ url, maxPages: limit, requestId: request.current.id }) });
    if (result.success) {
      request.current = null;
      setNotice('Crawl queued.');
      await refresh();
    } else {
      setNotice(result.error?.message || 'The crawl could not be queued.');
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
          <label className="grid gap-1">Starting page URL<input type="url" name="url" required className={control} /></label>
          <label className="grid gap-1">Maximum pages<input type="number" min="1" max={policy.pageCap} value={limit}
            onChange={(event) => setLimit(Number(event.target.value))} required className={control} /></label>
          <p>The crawl reserves {limit * policy.creditsPerPage} credits before starting.</p>
          <button disabled={pending} className={control}>Start crawl</button>
        </form>
      )}
      {policy && <div className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="font-semibold">Recent crawls</h2>
          <button className={control} onClick={() => void refresh()}>Refresh</button></div>
        {jobs.map((job) => (
          <article key={job.id} className="space-y-2 rounded-lg border border-slate-300 p-4 dark:border-slate-700">
            <p className="break-all">{job.url}</p>
            <p>{job.status}{job.pageCount != null ? ` · ${job.pageCount} pages` : ''}{job.errorCode ? ` · ${job.errorCode}` : ''}</p>
            {job.status === 'complete' && <div className="flex gap-2">{['csv', 'json', 'xlsx'].map((format) => (
              <button key={format} className={control} onClick={() => void download(job.id, format)}>{format.toUpperCase()}</button>
            ))}</div>}
          </article>
        ))}
      </div>}
    </section>
  );
}
