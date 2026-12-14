'use client';

import Link from 'next/link';
import { useAccessNavigation } from '../../components/AccessNavigation';
import { AdminHeading, AdminPanel } from '../../components/AccessAdmin';

export default function PlatformOverview() {
  const { platform } = useAccessNavigation();
  return (
    <div className="mx-auto max-w-5xl">
      <AdminHeading title="Platform overview" />
      <AdminPanel>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {platform.map(({ href, label }) => <Link key={href} href={href} className="btn btn-secondary btn-sm justify-start">{label}</Link>)}
        </div>
      </AdminPanel>
    </div>
  );
}
