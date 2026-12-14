'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../components/AccessAdmin';
import { useAccess, useCan } from '../../../lib/access';
import { fetchApi } from '../../../lib/api';
import type { CatalogPermission, PlatformRole, PlatformUser } from '../../../lib/platform-console';

export default function PlatformStaffPage() {
  const { access } = useAccess();
  const canManage = useCan('platform.staff.manage');
  const canReadUser = useCan('platform.users.read');
  const canEditTemplates = useCan('platform.role_templates.manage');
  const [userId, setUserId] = useState('');
  const [template, setTemplate] = useState<'member' | 'viewer'>('member');
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [busy, setBusy] = useState(false);
  const roles = useAccessResource<PlatformRole[]>('/platform/roles');
  const user = useAccessResource<PlatformUser>(canReadUser && userId ? `/platform/users/${encodeURIComponent(userId)}` : null);
  const permissions = useAccessResource<CatalogPermission[]>(canEditTemplates ? '/platform/permissions' : null);
  const editableRoles = roles.data?.filter((role) => role.permissions.every(({ permissionKey }) =>
    access?.platformPermissions.includes(permissionKey))) ?? [];

  async function save(event: FormEvent<HTMLFormElement>, path: string, method: 'PUT' | 'PATCH', field: string) {
    event.preventDefault();
    setBusy(true);
    setMessage({});
    const result = await fetchApi(path, { method,
      body: JSON.stringify({ [field]: new FormData(event.currentTarget).getAll(field) }),
    });
    setBusy(false);
    if (result.success) {
      setMessage({ success: method === 'PUT' ? 'Staff roles saved.' : 'Template saved.' });
      await Promise.all([user.reload(), permissions.reload()]);
    } else setMessage({ error: result.error?.message ?? 'Could not save platform access.' });
  }

  return (
    <div className="mx-auto max-w-6xl">
      <AdminHeading title="Platform staff">{canManage && <Link href="/platform/staff/new" className="btn btn-primary btn-sm">Create platform role</Link>}</AdminHeading>
      <AdminMessage {...message} />
      <AdminPanel title="Platform roles">
        <AdminMessage error={roles.error} loading={roles.loading} />
        <AdminTable label="Platform roles" columns={['Role', 'Description', 'Permissions']}>
          {roles.data?.map((role) => <tr key={role.id}><td>
            <Link href={`/platform/staff/${role.id}`} className="font-semibold text-indigo-700 dark:text-indigo-300">{role.name}</Link>
            {role.isSystem && <span className="badge badge-neutral ml-2">System</span>}
          </td><td>{role.description || '—'}</td><td>{role.permissions.length}</td></tr>)}
        </AdminTable>
      </AdminPanel>
      {canManage && <AdminPanel title="Assign staff roles">
        <form className="mb-3 flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault(); setUserId(String(new FormData(event.currentTarget).get('userId') ?? '').trim()); setMessage({});
        }}>
          <label className="min-w-0 flex-1 text-sm">User ID<input name="userId" className="input mt-1" required /></label>
          <button className="btn btn-secondary btn-sm">{canReadUser ? 'Find user' : 'Select user'}</button>
        </form>
        <AdminMessage error={user.error} loading={user.loading} />
        {userId && (!canReadUser || user.data) && <form key={userId} className="space-y-3" onSubmit={(event) =>
          void save(event, `/platform/staff/${encodeURIComponent(userId)}/roles`, 'PUT', 'roleIds')}>
          <p className="break-all text-sm">Replace role assignments for {user.data?.email ?? userId}.</p>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">Available platform roles</legend>
            {editableRoles.map((role) => <label key={role.id} className="flex gap-2 text-sm">
              <input name="roleIds" value={role.id} type="checkbox"
                defaultChecked={user.data?.platformRoleAssignments?.some(({ role: assigned }) => assigned.id === role.id)} />{role.name}
            </label>)}
          </fieldset>
          <button className="btn btn-primary btn-sm" disabled={busy}>Save staff roles</button>
        </form>}
      </AdminPanel>}
      {canEditTemplates && <AdminPanel title="Tenant role templates">
        <label className="block text-sm">Template<select className="input mt-1 max-w-xs" value={template}
          onChange={(event) => setTemplate(event.target.value === 'viewer' ? 'viewer' : 'member')}>
          <option value="member">Member</option><option value="viewer">Viewer</option>
        </select></label>
        <AdminMessage error={permissions.error} loading={permissions.loading} />
        {permissions.data && <form key={template} className="mt-3 space-y-3" onSubmit={(event) =>
          void save(event, `/platform/role-templates/${template}`, 'PATCH', 'permissionKeys')}>
          <fieldset className="grid max-h-96 gap-2 overflow-y-auto sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">Default permissions</legend>
            {permissions.data.filter(({ scope, deprecatedAt, grantable }) => scope === 'TENANT' && !deprecatedAt && grantable)
              .map((permission) => <label key={permission.key} className="flex gap-2 break-all text-sm">
                <input name="permissionKeys" type="checkbox" value={permission.key}
                  defaultChecked={permission.roles.some(({ key, organizationId }) => key === template && !organizationId)} />{permission.key}
              </label>)}
          </fieldset>
          <button className="btn btn-primary btn-sm" disabled={busy}>Save template</button>
        </form>}
      </AdminPanel>}
    </div>
  );
}
