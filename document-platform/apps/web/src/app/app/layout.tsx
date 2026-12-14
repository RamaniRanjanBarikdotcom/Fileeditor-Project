'use client';

import Link from 'next/link';
import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { LogOut, Sparkles } from 'lucide-react';
import { AccessNavigation, useAccessNavigation } from '../../components/AccessNavigation';
import { TenantSwitcher } from '../../components/TenantSwitcher';
import { useAccess } from '../../lib/access';
import { fetchApi, getAccessToken, setAccessToken } from '../../lib/api';

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { access, loading, error, refresh } = useAccess();
  const { workspace, administration, platform } = useAccessNavigation();
  const blogWorkspace = pathname.startsWith('/app/blog-studio');

  useEffect(() => {
    if (!loading && !access && !getAccessToken()) router.replace('/login');
  }, [access, loading, router]);

  async function logout() {
    await fetchApi('/auth/logout', { method: 'POST' });
    setAccessToken(null);
    router.replace('/login');
  }

  if (loading) return (
    <div className="flex min-h-[calc(100dvh-4rem)] items-center justify-center bg-white dark:bg-slate-950">
      <p className="flex items-center gap-3 text-sm font-medium text-slate-500 dark:text-slate-400" role="status">
        <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
        Opening your workspace…
      </p>
    </div>
  );
  if (!access) return error ? (
    <div className="mx-auto max-w-md px-4 py-12">
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>
      <button className="mt-4 rounded-lg bg-indigo-600 px-3 py-2 text-sm text-white" onClick={() => void refresh()}>
        Try again
      </button>
    </div>
  ) : null;

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col bg-white font-sans dark:bg-slate-950 lg:h-[calc(100dvh-4rem)] lg:flex-row">
      {!blogWorkspace && (
        <aside className="flex w-full flex-col border-b border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900 lg:w-64 lg:min-w-64 lg:border-b-0 lg:border-r">
          <header className="flex min-h-16 items-center gap-3 border-b border-slate-200 px-4 py-2 dark:border-slate-800">
            <div aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-slate-900 dark:text-white">{access.tenant?.name ?? 'Your workspaces'}</p>
              <TenantSwitcher />
            </div>
          </header>
          <div className="min-h-0 flex-1 lg:overflow-y-auto">
            <AccessNavigation items={workspace} label="Workspace" />
            <AccessNavigation items={administration} label="Workspace administration" />
            {process.env.NODE_ENV !== 'production' && platform.length > 0 &&
              <Link href="/platform" className="btn btn-ghost btn-sm mx-3">Platform console</Link>}
          </div>
          <div className="hidden items-center justify-between border-t border-slate-200 p-3 dark:border-slate-800 lg:flex">
            <span className="truncate text-xs font-bold text-slate-800 dark:text-slate-200">{access.user.email}</span>
            {!access.impersonation && <button onClick={() => void logout()} aria-label="Sign out"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950">
              <LogOut aria-hidden="true" className="h-4 w-4" />
            </button>}
          </div>
        </aside>
      )}
      <section className={`min-w-0 flex-1 overflow-y-auto bg-slate-50/50 dark:bg-slate-950 ${blogWorkspace ? '' : 'p-4 sm:p-6 md:p-8'}`}>
        {children}
      </section>
    </div>
  );
}
