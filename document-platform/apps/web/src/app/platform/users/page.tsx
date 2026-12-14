'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../components/AccessAdmin';
import type { PlatformUser } from '../../../lib/platform-console';
import { formatDate, personName, queryParameters, type CursorPage } from '../../../lib/tenant-admin';

export default function PlatformUsersPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const users = useAccessResource<CursorPage<PlatformUser>>(`/platform/users${queryParameters({ search, status, cursor })}`);
  return (
    <div className="mx-auto max-w-6xl">
      <AdminHeading title="Users" />
      <AdminPanel title="Search users">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          setSearch(String(fields.get('search') ?? '').trim()); setStatus(String(fields.get('status') ?? '')); setCursor(undefined);
        }}>
          <label className="min-w-0 flex-1 text-sm">Email or name<input name="search" type="search" className="input mt-1" /></label>
          <label className="text-sm">Status<select name="status" className="input mt-1">
            <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option>
          </select></label>
          <button className="btn btn-secondary btn-sm">Search</button>
        </form>
      </AdminPanel>
      <AdminPanel title="User accounts">
        <AdminMessage error={users.error} loading={users.loading} />
        <AdminTable label="User accounts" columns={['Name', 'Email', 'Status', 'Created']}>
          {users.data?.items.map((user) => <tr key={user.id}>
            <td><Link href={`/platform/users/${user.id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-300">{personName(user)}</Link></td>
            <td>{user.email}</td><td>{user.status}</td><td>{formatDate(user.createdAt)}</td>
          </tr>)}
          {!users.loading && !users.data?.items.length && <tr><td colSpan={4}>No matching users.</td></tr>}
        </AdminTable>
        <div className="mt-3 flex gap-2">
          {cursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(undefined)}>First page</button>}
          {users.data?.nextCursor && <button className="btn btn-secondary btn-sm" onClick={() => setCursor(users.data?.nextCursor ?? undefined)}>Next page</button>}
        </div>
      </AdminPanel>
    </div>
  );
}
