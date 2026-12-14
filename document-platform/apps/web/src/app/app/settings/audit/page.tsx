'use client';

import { AdminHeading, AdminMessage } from '../../../../components/AccessAdmin';
import { AccessAuditTable } from '../../../../components/AccessAuditTable';
import { useAccess, useCan } from '../../../../lib/access';

export default function TenantAuditPage() {
  const { access } = useAccess();
  const canRead = useCan('tenant.audit.read');
  const canExport = useCan('tenant.audit.export');
  return (
    <div className="mx-auto max-w-6xl">
      <AdminHeading title="Workspace audit" />
      {canRead ? <AccessAuditTable endpoint="/tenant/audit-logs" scope={access?.tenant?.id} canExport={canExport} /> :
        <AdminMessage error="You need permission to view this workspace audit." />}
    </div>
  );
}
