'use client';

import Link from 'next/link';
import { use, useState, type FormEvent } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../../../components/AccessAdmin';
import { useAccess, useCan } from '../../../../../lib/access';
import { fetchApi } from '../../../../../lib/api';
import {
  canOfferRole, formatDate, personName, toTenantOverride, type EffectivePermissions, type GrantOverride, type IssuedGrants,
  type PermissionGroup, type TenantMember, type WorkspaceRole,
} from '../../../../../lib/tenant-admin';

export default function MemberDetailPage({ params }: { params: Promise<{ membershipId: string }> }) {
  const { membershipId } = use(params);
  const { access } = useAccess();
  const canRead = useCan('tenant.members.read');
  const canAssign = useCan('tenant.members.assign_roles');
  const canReadRoles = useCan('tenant.roles.read');
  const path = `/tenant/members/${encodeURIComponent(membershipId)}`;
  const tenantId = access?.tenant?.id;
  const member = useAccessResource<TenantMember>(canRead ? path : null, tenantId);
  const effective = useAccessResource<EffectivePermissions>(canRead ? `${path}/effective-permissions` : null, tenantId);
  const grants = useAccessResource<IssuedGrants>(canAssign ? `${path}/grants` : null, tenantId);
  const roles = useAccessResource<WorkspaceRole[]>(canReadRoles && canAssign ? '/tenant/roles' : null, tenantId);
  const groups = useAccessResource<PermissionGroup[]>(canReadRoles && canAssign ? '/tenant/permissions' : null, tenantId);
  const [draft, setDraft] = useState<{ scope: string; items: GrantOverride[] }>();
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ error?: string; success?: string }>({});
  const own = member.data?.userId === access?.user.id;
  const editable = canAssign && !!member.data && !own;
  const scope = `${tenantId ?? ''}/${membershipId}`;
  const overrides = draft?.scope === scope ? draft.items : effective.data?.overrides ?? [];
  const held = new Set(access?.permissions);
  const isOwner = !!access?.roles.includes('owner') || !!access?.isSuperAdmin;
  const available = groups.data?.flatMap(({ permissions }) => permissions).filter(({ canGrant }) => canGrant) ?? [];

  async function update(suffix: string, payload: unknown, message: string) {
    setSaving(true);
    setResult({});
    const response = await fetchApi(`${path}/${suffix}`, { method: 'PUT', body: JSON.stringify(payload) });
    setSaving(false);
    if (!response.success) {
      setResult({ error: response.error?.message ?? 'The change could not be saved.' });
      return;
    }
    await Promise.all([member.reload(), effective.reload(), grants.reload()]);
    setDraft(undefined);
    setResult({ success: message });
  }

  function assignRoles(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const expires = String(fields.get('expiresAt') ?? '');
    void update('roles', { roleIds: fields.getAll('roles'), ...(expires && { expiresAt: new Date(expires).toISOString() }) }, 'Roles saved.');
  }

  function editOverride(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const permissionKey = String(fields.get('permissionKey') ?? '');
    if (!permissionKey) return;
    const expires = String(fields.get('expiresAt') ?? '');
    const override: GrantOverride = { permissionKey, effect: fields.get('effect') === 'DENY' ? 'DENY' : 'ALLOW',
      expiresAt: expires ? new Date(expires).toISOString() : null, reason: String(fields.get('reason') ?? '') || null };
    setDraft({ scope, items: [...overrides.filter((item) => item.permissionKey !== permissionKey), override] });
    event.currentTarget.reset();
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Link href="/app/settings/team" className="mb-3 inline-block text-sm font-semibold text-indigo-700 dark:text-indigo-300">Back to team</Link>
      <AdminHeading title={member.data ? personName(member.data.user) : 'Member access'}>
        {member.data && <span className="badge badge-neutral">{member.data.status}</span>}
      </AdminHeading>
      <AdminMessage error={canRead ? member.error ?? effective.error : 'You need permission to view member access.'}
        loading={member.loading} />
      <AdminMessage {...result} />
      {member.data && <AdminPanel title="Roles">
        <p className="mb-3 text-sm">{member.data.roles.map(({ name }) => name).join(', ') || 'No roles assigned'}</p>
        {editable && roles.data && <form key={member.data.roles.map(({ id }) => id).join(',')} onSubmit={assignRoles} className="space-y-3">
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">Role assignments</legend>
            {roles.data.map((role) => {
              const checked = member.data?.roles.some(({ id }) => id === role.id);
              const valid = canOfferRole(role, held, isOwner);
              return <label className="flex gap-2 text-sm" key={role.id} title={valid ? undefined : "You can't grant this role."}>
                <input name="roles" type="checkbox" defaultChecked={checked} value={role.id} disabled={!valid} />
                {role.name}
                {!valid && checked && <input type="hidden" name="roles" value={role.id} />}
              </label>;
            })}
          </fieldset>
          <label className="block text-sm">Expiration (optional)<input name="expiresAt" type="datetime-local" className="input mt-1 max-w-xs" /></label>
          <button className="btn btn-primary btn-sm" disabled={saving}>Save roles</button>
        </form>}
        <AdminMessage error={roles.error} loading={roles.loading} />
      </AdminPanel>}
      {editable && <AdminPanel title="Permission overrides">
        <AdminTable label="Permission overrides" columns={['Permission', 'Effect', 'Expires', 'Reason', 'Actions']}>
          {overrides.map(({ permissionKey, effect, expiresAt, reason }) => <tr key={permissionKey}>
            <td>{permissionKey}</td><td>{effect}</td><td>{formatDate(expiresAt)}</td><td>{reason || '—'}</td>
            <td><button className="btn btn-secondary btn-sm" onClick={() =>
              setDraft({ scope, items: overrides.filter((item) => item.permissionKey !== permissionKey) })}>Remove</button></td>
          </tr>)}
          {!overrides.length && <tr><td colSpan={5}>No overrides.</td></tr>}
        </AdminTable>
        <AdminMessage error={groups.error} loading={groups.loading} />
        {available.length > 0 && <form onSubmit={editOverride} className="my-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Permission<select name="permissionKey" className="input mt-1" required defaultValue="">
            <option disabled value="">Select a permission</option>
            {available.map(({ key }) => <option key={key} value={key}>{key}</option>)}
          </select></label>
          <label className="text-sm">Effect<select name="effect" className="input mt-1"><option value="ALLOW">Allow</option><option value="DENY">Deny</option></select></label>
          <label className="text-sm">Expiration (optional)<input type="datetime-local" name="expiresAt" className="input mt-1" /></label>
          <label className="text-sm">Reason (optional)<input name="reason" maxLength={500} className="input mt-1" /></label>
          <button className="btn btn-secondary btn-sm justify-self-start">Add or replace override</button>
        </form>}
        {draft?.scope === scope && <button className="btn btn-primary btn-sm" disabled={saving}
          onClick={() => void update('overrides', { items: overrides.map(toTenantOverride) }, 'Overrides saved.')}>Save overrides</button>}
      </AdminPanel>}
      {effective.data && <AdminPanel title="Effective permissions">
        <AdminTable label="Effective permissions" columns={['Permission', 'Access', 'Why']}>
          {(effective.data.explanation ?? effective.data.permissions.map((key) => ({ key, allowed: true, roleKeys: [] }))).map((permission) => (
            <tr key={permission.key}>
              <td>{permission.key}</td><td>{permission.allowed ? 'Allowed' : 'Unavailable'}</td>
              <td>{'override' in permission && permission.override ? `Member override: ${permission.override}` :
                'superAdmin' in permission && permission.superAdmin ? 'Super administrator' :
                  permission.roleKeys.join(', ') || ('reason' in permission ? permission.reason?.replaceAll('_', ' ').toLowerCase() : 'Assigned access')}</td>
            </tr>
          ))}
        </AdminTable>
      </AdminPanel>}
      {canAssign && <AdminPanel title="Grants made by this member">
        <AdminMessage error={grants.error} loading={grants.loading} />
        <AdminTable label="Grants made by this member" columns={['Grant', 'Granted to', 'Expiration', 'Status']}>
          {grants.data?.roles.map((grant) => <tr key={grant.id}><td>{grant.roleName}</td>
            <td><Link href={`/app/settings/team/${grant.membershipId}`} className="text-indigo-700 dark:text-indigo-300">View member</Link></td>
            <td>{formatDate(grant.expiresAt)}</td><td>{grant.exceedsGrantor ? 'Exceeds current access' : 'Active'}</td>
          </tr>)}
          {grants.data?.overrides.map((grant) => <tr key={grant.id}><td>{grant.permissionKey}</td>
            <td><Link href={`/app/settings/team/${grant.membershipId}`} className="text-indigo-700 dark:text-indigo-300">View member</Link></td>
            <td>{formatDate(grant.expiresAt)}</td><td>{grant.exceedsGrantor ? 'Exceeds current access' : 'Active'}</td>
          </tr>)}
          {grants.data && !grants.data.roles.length && !grants.data.overrides.length && <tr><td colSpan={4}>No grants made.</td></tr>}
        </AdminTable>
      </AdminPanel>}
    </div>
  );
}
