'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AdminDialog, AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../../components/AccessAdmin';
import { useAccess, useCan } from '../../../../lib/access';
import { fetchApi } from '../../../../lib/api';
import {
  canOfferRole, formatDate, personName, queryParameters, type CursorPage, type TenantInvite, type TenantMember, type WorkspaceRole,
} from '../../../../lib/tenant-admin';

type PendingAction = { label: string; endpoint: string; method: 'POST' | 'DELETE' };

export default function TeamPage() {
  const { access } = useAccess();
  const canRead = useCan('tenant.members.read');
  const canInvite = useCan('tenant.members.invite');
  const canReadRoles = useCan('tenant.roles.read');
  const canSuspend = useCan('tenant.members.suspend');
  const canRemove = useCan('tenant.members.remove');
  const [cursor, setCursor] = useState<string>();
  const [search, setSearch] = useState('');
  const [inviteCursor, setInviteCursor] = useState<string>();
  const [inviting, setInviting] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const tenantId = access?.tenant?.id;
  const members = useAccessResource<CursorPage<TenantMember>>(canRead ? `/tenant/members${queryParameters({ search, cursor })}` : null, tenantId);
  const invites = useAccessResource<CursorPage<TenantInvite>>(canRead ? `/tenant/invites${queryParameters({ cursor: inviteCursor })}` : null, tenantId);
  const roles = useAccessResource<WorkspaceRole[]>(canInvite && canReadRoles ? '/tenant/roles' : null, tenantId);
  const held = new Set(access?.permissions);
  const allowedRoles = roles.data?.filter((role) => canOfferRole(role, held, !!access?.roles.includes('owner') || !!access?.isSuperAdmin)) ?? [];

  async function mutate(action: PendingAction, body?: unknown) {
    setBusy(true);
    setError(undefined);
    setSuccess(undefined);
    const response = await fetchApi(action.endpoint, { method: action.method, body: body ? JSON.stringify(body) : undefined });
    setBusy(false);
    if (!response.success) {
      setError(response.error?.message ?? 'The team change did not go through.');
      return;
    }
    setSuccess(action.label);
    setInviting(false);
    setPending(null);
    await Promise.all([members.reload(), invites.reload()]);
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void mutate({ label: 'Invitation sent.', endpoint: '/tenant/invites', method: 'POST' },
      { email: fields.get('email'), roleIds: fields.getAll('roles') });
  }

  const pendingInvites = invites.data?.items.filter((item) => !item.revokedAt && !item.acceptedAt &&
    new Date(item.expiresAt).getTime() > (invites.fetchedAt ?? 0)) ?? [];

  return (
    <div className="mx-auto max-w-6xl">
      <AdminHeading title="Team">
        {canInvite && <button className="btn btn-primary btn-sm" onClick={() => { setError(undefined); setInviting(true); }}>Invite member</button>}
      </AdminHeading>
      {!canRead && <AdminMessage error="You need permission to view this team." />}
      {!pending && !inviting && <AdminMessage error={error} success={success} />}
      {canRead && <>
        <AdminPanel title="Members">
          <form className="mb-3 flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            setSearch(String(new FormData(event.currentTarget).get('search') ?? '').trim());
            setCursor(undefined);
          }}>
            <label className="min-w-0 flex-1 text-sm">Search members<input name="search" type="search" className="input mt-1" /></label>
            <button className="btn btn-secondary btn-sm">Search</button>
          </form>
          <AdminMessage error={members.error} loading={members.loading} />
          <AdminTable label="Team members" columns={['Name', 'Roles', 'Status', 'Invited by', 'Last active', 'Actions']}>
            {members.data?.items.map((member) => {
              const id = `/tenant/members/${member.id}`;
              const own = member.userId === access?.user.id;
              const suspended = member.status === 'SUSPENDED';
              return <tr key={member.id}>
                <td><Link href={`/app/settings/team/${member.id}`} className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300">{personName(member.user)}</Link>
                  {personName(member.user) !== member.user.email && <div className="text-xs text-slate-500 dark:text-slate-400">{member.user.email}</div>}</td>
                <td>{member.roles.map(({ name }) => name).join(', ') || 'No roles'}</td>
                <td><span className="badge badge-neutral">{member.status}</span></td>
                <td>{personName(member.invitedBy)}</td>
                <td>{formatDate(member.lastActivityAt)}</td>
                <td><div className="flex flex-wrap gap-2">
                  {canSuspend && !own && <button className="btn btn-secondary btn-sm" onClick={() => {
                    setError(undefined);
                    setPending({ label: suspended ? 'Reactivate member' : 'Suspend member', endpoint: `${id}/${suspended ? 'reactivate' : 'suspend'}`, method: 'POST' });
                  }}>{suspended ? 'Reactivate' : 'Suspend'}</button>}
                  {canRemove && !own && <button className="btn btn-secondary btn-sm" onClick={() => {
                    setError(undefined);
                    setPending({ label: 'Remove member', endpoint: id, method: 'DELETE' });
                  }}>Remove</button>}
                </div></td>
              </tr>;
            })}
            {!members.loading && !members.data?.items.length && <tr><td colSpan={6}>No members found.</td></tr>}
          </AdminTable>
          <div className="mt-3 flex gap-2">
            {cursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(undefined)}>First page</button>}
            {members.data?.nextCursor && <button className="btn btn-secondary btn-sm"
              onClick={() => setCursor(members.data?.nextCursor ?? undefined)}>Next page</button>}
          </div>
        </AdminPanel>
        <AdminPanel title="Pending invitations">
          <AdminMessage error={invites.error} loading={invites.loading} />
          <AdminTable label="Pending invitations" columns={['Email', 'Expires', 'Actions']}>
            {pendingInvites.map((item) => <tr key={item.id}>
              <td>{item.email}</td><td>{formatDate(item.expiresAt)}</td>
              <td>{canInvite && <div className="flex gap-2">
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() =>
                  void mutate({ label: 'Invitation resent.', endpoint: `/tenant/invites/${item.id}/resend`, method: 'POST' })}>Resend</button>
                <button className="btn btn-secondary btn-sm" onClick={() => {
                  setError(undefined);
                  setPending({ label: 'Revoke invitation', endpoint: `/tenant/invites/${item.id}`, method: 'DELETE' });
                }}>Revoke</button>
              </div>}</td>
            </tr>)}
            {!invites.loading && !pendingInvites.length && <tr><td colSpan={3}>No pending invitations on this page.</td></tr>}
          </AdminTable>
          <div className="mt-3 flex gap-2">
            {inviteCursor && <button className="btn btn-secondary btn-sm" onClick={() => setInviteCursor(undefined)}>First page</button>}
            {invites.data?.nextCursor && <button className="btn btn-secondary btn-sm"
              onClick={() => setInviteCursor(invites.data?.nextCursor ?? undefined)}>Next page</button>}
          </div>
        </AdminPanel>
      </>}
      <AdminDialog title="Invite member" open={inviting} onClose={() => setInviting(false)}>
        <AdminMessage error={error ?? roles.error} loading={roles.loading} />
        <form onSubmit={invite} className="space-y-4">
          <label className="block text-sm">Email<input className="input mt-1" name="email" type="email" required maxLength={254} /></label>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Roles</legend>
            {allowedRoles.map((role) => <label key={role.id} className="flex gap-2 text-sm">
              <input name="roles" type="checkbox" value={role.id} defaultChecked={role.key === 'member'} />{role.name}
            </label>)}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy || roles.loading}>Send invitation</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setInviting(false)}>Cancel</button>
          </div>
        </form>
      </AdminDialog>
      <AdminDialog title={pending?.label ?? 'Confirm team change'} open={!!pending} onClose={() => setPending(null)}>
        <AdminMessage error={error} />
        <p className="mb-4 text-sm">Confirm this change to workspace access.</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => { if (pending) void mutate(pending); }}>{pending?.label}</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setPending(null)}>Cancel</button>
        </div>
      </AdminDialog>
    </div>
  );
}
