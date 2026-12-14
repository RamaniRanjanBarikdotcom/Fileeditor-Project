'use client';

import Link from 'next/link';
import { use, useState, type FormEvent } from 'react';
import { AdminDialog, AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../../components/AccessAdmin';
import { useAccess, useCan } from '../../../../lib/access';
import { fetchApi } from '../../../../lib/api';
import type { PlatformUser } from '../../../../lib/platform-console';
import { formatDate, personName } from '../../../../lib/tenant-admin';

const actions = { suspend: 'Suspend user', reactivate: 'Reactivate user', 'sign-out': 'Force sign-out' } as const;

export default function PlatformUserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { access } = useAccess();
  const canManage = useCan('platform.users.manage');
  const path = `/platform/users/${id}`;
  const user = useAccessResource<PlatformUser>(path);
  const [action, setAction] = useState<keyof typeof actions>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action) return;
    setBusy(true);
    setError(undefined);
    setSuccess(undefined);
    const result = await fetchApi(`${path}/${action}`, { method: 'POST',
      body: JSON.stringify({ reason: new FormData(event.currentTarget).get('reason') || undefined }) });
    setBusy(false);
    if (result.success) {
      setSuccess(action === 'sign-out' ? 'Sessions revoked.' : action === 'suspend' ? 'User suspended.' : 'User reactivated.');
      setAction(undefined);
      await user.reload();
    } else setError(result.error?.message ?? 'Could not update this user.');
  }

  const manageable = canManage && user.data && id !== access?.user.id && (!user.data.isSuperAdmin || access?.isSuperAdmin);

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/platform/users" className="mb-3 inline-block text-sm text-indigo-700 dark:text-indigo-300">Back to users</Link>
      <AdminHeading title={user.data ? personName(user.data) : 'User details'}>
        {user.data && <span className="badge badge-neutral">{user.data.status}</span>}
      </AdminHeading>
      <AdminMessage error={user.error ?? (!action ? error : undefined)} loading={user.loading} success={success} />
      {user.data && <>
        <AdminPanel title="Account">
          <dl className="grid gap-3 break-all text-sm sm:grid-cols-2">
            <div><dt className="font-semibold">Email</dt><dd>{user.data.email}</dd></div>
            <div><dt className="font-semibold">User ID</dt><dd>{user.data.id}</dd></div>
            <div><dt className="font-semibold">Created</dt><dd>{formatDate(user.data.createdAt)}</dd></div>
            <div><dt className="font-semibold">Tokens valid after</dt><dd>{formatDate(user.data.tokensValidAfter)}</dd></div>
          </dl>
          {manageable && <div className="mt-4 flex flex-wrap gap-2">
            <button className="btn btn-secondary btn-sm" onClick={() => setAction('sign-out')}>Force sign-out</button>
            <button className="btn btn-secondary btn-sm" onClick={() => setAction(user.data?.status === 'ACTIVE' ? 'suspend' : 'reactivate')}>
              {user.data.status === 'ACTIVE' ? 'Suspend user' : 'Reactivate user'}
            </button>
          </div>}
        </AdminPanel>
        <AdminPanel title="Workspace memberships">
          <AdminTable label="Workspace memberships" columns={['Workspace', 'Status', 'Role grants']}>
            {user.data.memberships?.map(({ id, status, organization, memberRoles }) => <tr key={id}>
              <td>{organization.name}</td><td>{status}</td><td>{memberRoles.length}</td></tr>)}
            {!user.data.memberships?.length && <tr><td colSpan={3}>No workspace memberships.</td></tr>}
          </AdminTable>
        </AdminPanel>
        <AdminPanel title="Platform roles">
          <ul className="space-y-1 text-sm">{user.data.platformRoleAssignments?.map(({ id, role, expiresAt }) =>
            <li key={id}>{role.name}{expiresAt ? ` · expires ${formatDate(expiresAt)}` : ''}</li>)}
            {!user.data.platformRoleAssignments?.length && <li>No platform roles.</li>}
          </ul>
        </AdminPanel>
        <AdminPanel title="Recent sessions">
          <AdminTable label="Recent sessions" columns={['Created', 'Expires', 'Revoked']}>
            {user.data.refreshSessions?.map(({ id, createdAt, expiresAt, revokedAt }) => <tr key={id}>
              <td>{formatDate(createdAt)}</td><td>{formatDate(expiresAt)}</td><td>{formatDate(revokedAt)}</td></tr>)}
            {!user.data.refreshSessions?.length && <tr><td colSpan={3}>No recorded sessions.</td></tr>}
          </AdminTable>
        </AdminPanel>
      </>}
      <AdminDialog title={action ? actions[action] : 'Confirm account change'} open={!!action} onClose={() => setAction(undefined)}>
        <AdminMessage error={error} />
        <form onSubmit={(event) => void update(event)} className="space-y-3">
          <label className="block text-sm">Reason<input name="reason" className="input mt-1" maxLength={500} required={action === 'suspend'} /></label>
          <div className="flex gap-2"><button className="btn btn-primary btn-sm" disabled={busy}>Confirm</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAction(undefined)}>Cancel</button></div>
        </form>
      </AdminDialog>
    </div>
  );
}
