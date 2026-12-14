'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../components/AccessAdmin';
import { fetchApi } from '../../../lib/api';
import { startImpersonating } from '../../../lib/impersonation-session';
import type { ImpersonationRecord } from '../../../lib/platform-console';
import { formatDate, queryParameters, type CursorPage } from '../../../lib/tenant-admin';

export default function ImpersonationsPage() {
  const router = useRouter();
  const [active, setActive] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const rows = useAccessResource<CursorPage<ImpersonationRecord>>(`/platform/impersonations${queryParameters({ active, cursor })}`);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const fields = new FormData(event.currentTarget);
    const result = await fetchApi<{ session: ImpersonationRecord; accessToken: string }>('/platform/impersonations', {
      method: 'POST', body: JSON.stringify({ targetUserId: fields.get('targetUserId'), organizationId: fields.get('organizationId'),
        reason: fields.get('reason'), minutes: Number(fields.get('minutes')) }),
    });
    setBusy(false);
    if (result.success && result.data && startImpersonating(result.data)) router.replace('/app');
    else setError(result.error?.message ?? 'Could not start impersonation.');
  }

  async function end(id: string) {
    setBusy(true);
    setError(undefined);
    const response = await fetchApi(`/platform/impersonations/${id}/end`, { method: 'POST', body: '{}' });
    setBusy(false);
    if (response.success) await rows.reload();
    else setError(response.error?.message ?? 'Could not end this session.');
  }

  return <div className="mx-auto max-w-6xl">
    <AdminHeading title="Impersonation" />
    <AdminMessage error={error} />
    <AdminPanel title="Start a support session">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void start(event)}>
        <label className="text-sm">Target user ID<input name="targetUserId" className="input mt-1" required /></label>
        <label className="text-sm">Workspace ID<input name="organizationId" className="input mt-1" required /></label>
        <label className="text-sm">Reason<input name="reason" className="input mt-1" maxLength={500} required /></label>
        <label className="text-sm">Minutes<input name="minutes" className="input mt-1" type="number" min={1} defaultValue={15} required /></label>
        <button className="btn btn-primary btn-sm justify-self-start" disabled={busy}>Act as user</button>
      </form>
    </AdminPanel>
    <AdminPanel title="Impersonation sessions">
      <label className="mb-3 block text-sm">Session status<select className="input mt-1 max-w-xs" value={active}
        onChange={(event) => { setActive(event.target.value); setCursor(undefined); }}>
        <option value="">All sessions</option><option value="true">Active</option><option value="false">Ended or expired</option>
      </select></label>
      <AdminMessage error={rows.error} loading={rows.loading} />
      <AdminTable label="Impersonation sessions" columns={['Target', 'Actor', 'Reason', 'Expires', 'Status', 'Actions']}>
        {rows.data?.items.map((row) => {
          const expired = new Date(row.expiresAt).getTime() <= (rows.fetchedAt ?? 0);
          return <tr key={row.id}>
            <td>{row.targetUserId}</td><td>{row.actorUserId}</td><td>{row.reason}</td><td>{formatDate(row.expiresAt)}</td>
            <td>{row.endedAt ? 'Ended' : expired ? 'Expired' : 'Active'}</td>
            <td>{!row.endedAt && !expired && <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void end(row.id)}>End session</button>}</td>
          </tr>;
        })}
        {!rows.loading && !rows.data?.items.length && <tr><td colSpan={6}>No matching sessions.</td></tr>}
      </AdminTable>
      <div className="mt-3 flex gap-2">
        {cursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(undefined)}>First page</button>}
        {rows.data?.nextCursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(rows.data?.nextCursor ?? undefined)}>Next page</button>}
      </div>
    </AdminPanel>
  </div>;
}
