'use client';

import { useState } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../components/AccessAdmin';
import { formatDate, queryParameters, type CursorPage } from '../../../lib/tenant-admin';

const logViews = {
  'conversion-events': 'Conversions', 'webhook-events': 'Webhooks', outbox: 'Failed outbox',
  queues: 'Queues', 'blog-logs': 'Blog Studio',
} as const;
type LogView = keyof typeof logViews;
interface LogRow {
  id: string; createdAt: string; status?: string; eventType?: string; action?: string; provider?: string;
  outcome?: string; conversionJobId?: string; aggregateId?: string; eventId?: string; resourceId?: string;
}
interface QueueReport {
  enabled: boolean;
  queues: { name: string; counts: Record<string, number>; failed: { id: string; task: string; attemptsMade: number; finishedOn?: number }[] }[];
}
const views = Object.keys(logViews) as LogView[];

export default function PlatformSystemPage() {
  const [view, setView] = useState<LogView>('conversion-events');
  const [cursor, setCursor] = useState<string>();
  const logs = useAccessResource<CursorPage<LogRow>>(view !== 'queues' ? `/platform/system/${view}${queryParameters({ cursor })}` : null);
  const queues = useAccessResource<QueueReport>(view === 'queues' ? '/platform/system/queues' : null);
  return (
    <div className="mx-auto max-w-7xl">
      <AdminHeading title="System logs" />
      <nav aria-label="System log views" className="mb-4 flex gap-2 overflow-x-auto pb-2">
        {views.map((key) => <button key={key} type="button" aria-current={view === key ? 'page' : undefined}
          className={`btn btn-sm shrink-0 ${view === key ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setView(key); setCursor(undefined); }}>
          {logViews[key]}</button>)}
      </nav>
      <AdminPanel title={logViews[view]}>
        <AdminMessage error={logs.error ?? queues.error} loading={logs.loading || queues.loading} />
        {view === 'queues' ? queues.data?.enabled ? <AdminTable label="Queue health" columns={['Queue', 'Counts', 'Failed jobs']}>
          {queues.data.queues.map((queue) => <tr key={queue.name}>
            <td>{queue.name}</td><td>{Object.entries(queue.counts).map(([key, count]) => `${key}: ${count}`).join(', ')}</td>
            <td><details><summary className="cursor-pointer">{queue.failed.length} shown</summary><ul className="mt-2 space-y-1 text-xs">
              {queue.failed.map((job) => <li key={job.id}>{job.task} · {job.id} · {job.attemptsMade} attempts
                {job.finishedOn ? ` · ${formatDate(new Date(job.finishedOn).toISOString())}` : ''}</li>)}</ul></details></td>
          </tr>)}
        </AdminTable> : queues.data && <p className="text-sm">Queues are disabled in this deployment.</p> :
          <><AdminTable label={logViews[view]} columns={['When', 'Event', 'Status', 'Reference']}>
            {logs.data?.items.map((row) => <tr key={row.id}><td>{formatDate(row.createdAt)}</td><td>{row.eventType ?? row.action}</td>
              <td>{row.status ?? row.outcome ?? row.provider ?? '—'}</td>
              <td>{row.conversionJobId ?? row.aggregateId ?? row.eventId ?? row.resourceId ?? row.id}</td></tr>)}
            {!logs.loading && !logs.data?.items.length && <tr><td colSpan={4}>No events in this view.</td></tr>}
          </AdminTable>
          <div className="mt-3 flex gap-2">
            {cursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(undefined)}>First page</button>}
            {logs.data?.nextCursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(logs.data?.nextCursor ?? undefined)}>Next page</button>}
          </div></>}
      </AdminPanel>
    </div>
  );
}
