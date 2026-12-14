'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Shield } from 'lucide-react';
import { subscribeAuthSession } from '../lib/api';
import { useAccess } from '../lib/access';
import { impersonationSession, stopImpersonating } from '../lib/impersonation-session';
import { minutesRemaining } from '../lib/platform-console';

export function ImpersonationBanner() {
  const { access } = useAccess();
  const pathname = usePathname();
  const router = useRouter();
  const [now, setNow] = useState(Date.now);
  const localSession = useSyncExternalStore(subscribeAuthSession, impersonationSession, () => null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const acting = access?.impersonation ?? localSession;
  useEffect(() => {
    if (!acting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [acting]);
  const viewing = access?.isSuperAdmin && access.tenant && pathname.startsWith('/app');
  if (!acting && !viewing) return null;

  async function end(id: string) {
    setBusy(true);
    const failure = await stopImpersonating(id);
    setBusy(false);
    if (failure) setError(failure);
    else router.replace('/platform/impersonations');
  }

  const minutes = acting?.expiresAt ? minutesRemaining(acting.expiresAt, now) : 0;
  return <>
    <div aria-hidden="true" className="h-14 shrink-0 sm:h-12" />
    <aside aria-label="Elevated workspace access" className="fixed inset-x-0 bottom-0 z-50 border-t border-amber-400 bg-amber-50 p-2.5 text-sm text-amber-950 shadow-lg dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 font-medium">
          <Shield aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{acting ? (minutes ? `Acting as ${access?.user.email ?? 'the target user'} · ends in ${minutes} min` :
            'Impersonation ended') : `Viewing ${access?.tenant?.name} as super admin`}</span>
        </p>
        {acting ? <button type="button" className="btn btn-secondary btn-sm ml-auto shrink-0" disabled={busy} onClick={() => void end(acting.sessionId)}>
          {minutes ? 'End now' : 'Return to platform'}
        </button> : <Link className="btn btn-secondary btn-sm ml-auto shrink-0" href="/platform">Return to platform</Link>}
      </div>
      <div role="alert" className={error ? 'mx-auto mt-1 max-w-7xl text-sm' : 'sr-only'}>{error}</div>
    </aside>
  </>;
}
