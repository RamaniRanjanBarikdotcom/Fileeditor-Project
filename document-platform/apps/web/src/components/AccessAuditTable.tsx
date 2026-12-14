'use client';

import { useState, type FormEvent } from 'react';
import { AdminMessage, AdminPanel, AdminTable, useAccessResource } from './AccessAdmin';
import { fetchWithAuth } from '../lib/api';
import { formatDate, queryParameters, type CursorPage } from '../lib/tenant-admin';

interface AuditRow {
  id: string;
  createdAt: string;
  action: string;
  category: string;
  outcome: string;
  organizationId?: string | null;
  userId?: string | null;
  appKey?: string | null;
  impersonatorUserId?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  beforeJson?: unknown;
  afterJson?: unknown;
  metadataJson?: unknown;
}

const categories = ['ACTIVITY', 'ACCESS', 'SECURITY', 'DENIED', 'SYSTEM'];

export function AccessAuditTable({ endpoint, scope, platform = false, organizationId, canExport }: {
  endpoint: string; scope?: string; platform?: boolean; organizationId?: string; canExport: boolean;
}) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [cursor, setCursor] = useState<string>();
  const [downloadError, setDownloadError] = useState<string>();
  const [downloading, setDownloading] = useState(false);
  const scopedFilters = organizationId ? { ...filters, organizationId } : filters;
  const results = useAccessResource<CursorPage<AuditRow>>(`${endpoint}${queryParameters({ ...scopedFilters, cursor })}`, scope);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value).trim()]));
    if (values.from) values.from = `${values.from}T00:00:00.000Z`;
    if (values.until) values.until = `${values.until}T23:59:59.999Z`;
    setFilters(values);
    setCursor(undefined);
  }

  async function exportCsv() {
    setDownloading(true);
    setDownloadError(undefined);
    try {
      const response = await fetchWithAuth(`/api/v1${endpoint}/export${queryParameters(scopedFilters)}`);
      if (!response.ok) throw new Error('The audit export could not be downloaded.');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'audit-logs.csv';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      setDownloadError('The audit export could not be downloaded.');
    } finally {
      setDownloading(false);
    }
  }

  return <>
    <AdminPanel title="Filters">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-sm">From<input name="from" type="date" className="input mt-1" /></label>
        <label className="text-sm">Until<input name="until" type="date" className="input mt-1" /></label>
        <label className="text-sm">Category<select name="category" className="input mt-1"><option value="">All categories</option>
          {categories.map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <label className="text-sm">Outcome<select name="outcome" className="input mt-1"><option value="">All outcomes</option>
          {['ALLOWED', 'DENIED', 'FAILED'].map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <label className="text-sm">App<input name="appKey" className="input mt-1" maxLength={40} /></label>
        <label className="text-sm">Action starts with<input name="actionPrefix" className="input mt-1" maxLength={120} /></label>
        <label className="text-sm">User ID<input name="userId" className="input mt-1" maxLength={120} /></label>
        {platform && <label className="text-sm">Workspace ID<input name="organizationId" className="input mt-1" maxLength={120} /></label>}
        <label className="text-sm">Resource type<input name="resourceType" className="input mt-1" maxLength={120} /></label>
        <label className="text-sm">Resource ID<input name="resourceId" className="input mt-1" maxLength={120} /></label>
        <label className="flex items-center gap-2 text-sm"><input name="impersonationOnly" value="true" type="checkbox" />Impersonation only</label>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
          <button className="btn btn-primary btn-sm">Apply filters</button>
          <button type="reset" className="btn btn-secondary btn-sm" onClick={() => { setFilters({}); setCursor(undefined); }}>Clear</button>
          {canExport && <button type="button" className="btn btn-secondary btn-sm" disabled={downloading}
            onClick={() => void exportCsv()}>{downloading ? 'Exporting…' : 'Export CSV'}</button>}
        </div>
      </form>
    </AdminPanel>
    <AdminPanel title="Audit events">
      <AdminMessage loading={results.loading} error={downloadError ?? results.error} />
      <AdminTable label="Audit events" columns={['When', 'Action', 'Category', 'Outcome', 'Actor', 'Details']}>
        {results.data?.items.map((item) => <tr key={item.id}>
          <td>{formatDate(item.createdAt)}</td><td>{item.action}</td><td>{item.category}</td><td>{item.outcome}</td>
          <td><div>{item.userId || 'System'}</div>{item.impersonatorUserId && <div className="text-xs">Acted as by {item.impersonatorUserId}</div>}</td>
          <td><details><summary className="cursor-pointer text-indigo-700 dark:text-indigo-300">View details</summary>
            <pre className="max-w-[20rem] whitespace-pre-wrap break-all text-xs">{JSON.stringify({
              workspace: item.organizationId, app: item.appKey, resourceType: item.resourceType, resourceId: item.resourceId,
              before: item.beforeJson, after: item.afterJson, details: item.metadataJson,
            }, null, 2)}</pre></details></td>
        </tr>)}
        {!results.loading && !results.data?.items.length && <tr><td colSpan={6}>No matching audit events.</td></tr>}
      </AdminTable>
      <div className="mt-3 flex gap-2">
        {cursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(undefined)}>First page</button>}
        {results.data?.nextCursor && <button className="btn btn-secondary btn-sm"
          onClick={() => setCursor(results.data?.nextCursor ?? undefined)}>Next page</button>}
      </div>
    </AdminPanel>
  </>;
}
