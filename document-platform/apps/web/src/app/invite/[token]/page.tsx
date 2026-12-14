'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useState, type FormEvent } from 'react';
import { AdminHeading, AdminMessage, AdminPanel, useAccessResource } from '../../../components/AccessAdmin';
import { useAccess } from '../../../lib/access';
import { fetchApi, restoreAccessToken, setAccessToken } from '../../../lib/api';
import { formatDate } from '../../../lib/tenant-admin';

interface InvitePreview {
  tenantName: string;
  inviter?: { firstName?: string | null; lastName?: string | null };
  expiresAt: string;
}
interface AcceptedInvite {
  organizationId: string;
  droppedRoleIds: string[];
}

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  const path = valid ? `/invites/${encodeURIComponent(token)}` : null;
  const preview = useAccessResource<InvitePreview>(path);
  const router = useRouter();
  const { access, loading } = useAccess();
  const [creating, setCreating] = useState(false);
  const [restored, setRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [accepted, setAccepted] = useState<AcceptedInvite>();
  const inviter = [preview.data?.inviter?.firstName, preview.data?.inviter?.lastName].filter(Boolean).join(' ');

  useEffect(() => { void restoreAccessToken().finally(() => setRestored(true)); }, []);

  async function enter(organizationId: string) {
    const result = await fetchApi<{ accessToken: string }>('/auth/switch-tenant', {
      method: 'POST', body: JSON.stringify({ organizationId }),
    });
    if (result.success && result.data) {
      setAccessToken(result.data.accessToken);
      router.replace('/app');
    } else setError(result.error?.message ?? 'Could not open the workspace.');
  }

  async function accept() {
    if (!path) return;
    setBusy(true);
    setError(undefined);
    const result = await fetchApi<AcceptedInvite>(`${path}/accept`, { method: 'POST' });
    setBusy(false);
    if (result.success && result.data) setAccepted(result.data);
    else setError(result.error?.code === 'PERMISSION_DENIED'
      ? 'Sign in with the verified email address that received this invitation.'
      : result.error?.message ?? 'Could not accept this invitation.');
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const fields = new FormData(event.currentTarget);
    const result = await fetchApi<{ accessToken: string; invitation?: AcceptedInvite }>(creating ? '/auth/register' : '/auth/login', {
      method: 'POST', body: JSON.stringify({ email: fields.get('email'), password: fields.get('password'), ...(creating && { inviteToken: token }) }),
    });
    setBusy(false);
    if (result.success && result.data) {
      setAccessToken(result.data.accessToken);
      if (result.data.invitation) setAccepted(result.data.invitation);
    } else setError(result.error?.message ?? 'Could not sign in.');
  }

  async function changeAccount() {
    await fetchApi('/auth/logout', { method: 'POST' });
    setAccessToken(null);
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <AdminHeading title="Workspace invitation" />
      <AdminPanel>
        <AdminMessage loading={preview.loading || !restored || loading}
          error={error ?? (!valid || (restored && !preview.loading && !preview.data && !accepted) ? 'This invitation is invalid or has expired.' : undefined)} />
        {accepted ? <>
          <p role="status" className="mb-3 text-sm">You joined {preview.data?.tenantName ?? 'the workspace'}.</p>
          {accepted.droppedRoleIds.length > 0 && <p className="mb-4 text-sm">Some invited roles were unavailable. Ask your workspace administrator if you need more access.</p>}
          <button className="btn btn-primary btn-sm" onClick={() => void enter(accepted.organizationId)}>Open workspace</button>
        </> : preview.data && restored && !loading ? <>
          <h2 className="mb-2 text-lg font-semibold">Join {preview.data.tenantName}</h2>
          <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">
            {inviter && <>{inviter} invited you. </>}This invitation expires {formatDate(preview.data.expiresAt)}.
          </p>
          {access ? <div className="space-y-3">
            <p className="text-sm">Signed in as <strong>{access.user.email}</strong>.</p>
            <button className="btn btn-primary btn-sm" disabled={busy || !!access.impersonation} onClick={() => void accept()}>Accept invitation</button>
            <button className="btn btn-secondary btn-sm ml-2" disabled={busy || !!access.impersonation} onClick={() => void changeAccount()}>Use another account</button>
          </div> : <form onSubmit={(event) => void signIn(event)} className="space-y-3">
            <label className="block text-sm">Invited email<input className="input mt-1" name="email" type="email" required autoComplete="username" /></label>
            <label className="block text-sm">Password<input className="input mt-1" name="password" type="password" required
              minLength={creating ? 8 : undefined} autoComplete={creating ? 'new-password' : 'current-password'} /></label>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary btn-sm" disabled={busy}>{creating ? 'Create account and join' : 'Sign in'}</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setError(undefined); setCreating(!creating); }}>
                {creating ? 'Use an existing account' : 'Create an account'}
              </button>
            </div>
          </form>}
        </> : !preview.loading && <Link href="/app" className="text-sm text-indigo-700 dark:text-indigo-300">Back to workspace</Link>}
      </AdminPanel>
    </div>
  );
}
