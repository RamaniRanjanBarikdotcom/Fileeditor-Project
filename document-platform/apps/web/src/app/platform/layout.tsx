'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Shield } from 'lucide-react';
import type { ReactNode } from 'react';
import { AccessNavigation, useAccessNavigation } from '../../components/AccessNavigation';
import { AdminHeading, AdminMessage } from '../../components/AccessAdmin';
import { useAccess } from '../../lib/access';

export default function PlatformLayout({ children }: { children: ReactNode }) {
  const { access, loading, error } = useAccess();
  const pathname = usePathname();
  const { platform } = useAccessNavigation();
  if (process.env.NODE_ENV === 'production') {
    return <section className="mx-auto max-w-xl px-4 py-10"><AdminHeading title="Platform console" />
      <p>The platform console will open after staff multi-factor authentication is enabled.</p></section>;
  }
  if (loading) return <div className="p-8"><AdminMessage loading /></div>;
  if (!access || !platform.some(({ href }) => pathname === '/platform' || pathname === href || pathname.startsWith(`${href}/`))) {
    return <section className="mx-auto max-w-xl px-4 py-10"><AdminHeading title="Platform console" />
      <AdminMessage error={error ?? 'You need permission to open this platform page.'} />
      <Link href={!access ? '/login?redirect=/platform' : '/app'} className="btn btn-secondary btn-sm">{!access ? 'Sign in' : 'Back to workspace'}</Link>
    </section>;
  }
  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col bg-slate-50 dark:bg-slate-950 lg:flex-row">
      <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:w-56 lg:border-b-0 lg:border-r">
        <header className="flex items-center gap-2 px-4 py-4 text-sm font-semibold">
          <Shield aria-hidden="true" className="h-5 w-5 text-indigo-600 dark:text-indigo-300" /> Platform console
        </header>
        <AccessNavigation items={platform} label="Platform console" />
        <Link className="btn btn-ghost btn-sm m-3 self-start" href="/app">Back to workspace</Link>
      </aside>
      <section className="w-full min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</section>
    </div>
  );
}
