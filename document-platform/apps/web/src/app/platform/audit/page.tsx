'use client';

import { AdminHeading } from '../../../components/AccessAdmin';
import { AccessAuditTable } from '../../../components/AccessAuditTable';
import { useCan } from '../../../lib/access';

export default function PlatformAuditPage() {
  const canExport = useCan('platform.audit.export');
  return <div className="mx-auto max-w-7xl"><AdminHeading title="Platform audit" />
    <AccessAuditTable endpoint="/platform/audit-logs" platform canExport={canExport} /></div>;
}
