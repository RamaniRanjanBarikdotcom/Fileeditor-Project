'use client';

import Link from 'next/link';
import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../../components/AccessAdmin';
import { useAccess, useCan } from '../../../../lib/access';
import type { WorkspaceRole } from '../../../../lib/tenant-admin';

export default function TenantRolesPage() {
  const { access } = useAccess();
  const canRead = useCan('tenant.roles.read');
  const canManage = useCan('tenant.roles.manage');
  const roles = useAccessResource<WorkspaceRole[]>(canRead ? '/tenant/roles' : null, access?.tenant?.id);
  return (
    <div className="mx-auto max-w-5xl">
      <AdminHeading title="Roles">
        {canManage && <Link href="/app/settings/roles/new" className="btn btn-primary btn-sm">Create role</Link>}
      </AdminHeading>
      <AdminMessage error={canRead ? roles.error : 'You need permission to view workspace roles.'} loading={roles.loading} />
      {roles.data && [true, false].map((system) => (
        <AdminPanel key={String(system)} title={system ? 'System templates' : 'Custom roles'}>
          <AdminTable label={system ? 'System templates' : 'Custom roles'} columns={['Role', 'Description', 'Permissions']}>
            {roles.data?.filter(({ isSystem }) => isSystem === system).map((role) => <tr key={role.id}>
              <td><Link className="font-medium text-indigo-700 hover:underline dark:text-indigo-300"
                href={`/app/settings/roles/${role.id}`}>{role.name}</Link>{system && <span className="badge badge-neutral ml-2">Read-only</span>}</td>
              <td>{role.description || '—'}</td><td>{role.effectivePermissions.length}</td>
            </tr>)}
            {!roles.data?.some(({ isSystem }) => isSystem === system) && <tr><td colSpan={3}>No roles in this group.</td></tr>}
          </AdminTable>
        </AdminPanel>
      ))}
    </div>
  );
}
