'use client';

import { AdminHeading, AdminMessage, AdminPanel, AdminTable, useAccessResource } from '../../../components/AccessAdmin';

export default function PlatformSettingsPage() {
  const flags = useAccessResource<Record<string, boolean>>('/platform/feature-flags');
  return (
    <div className="mx-auto max-w-5xl"><AdminHeading title="Deployment settings" />
      <AdminPanel title="Feature flags">
        <AdminMessage error={flags.error} loading={flags.loading} />
        <AdminTable label="Deployment feature flags" columns={['Feature', 'Status']}>
          {Object.entries(flags.data ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, enabled]) =>
            <tr key={key}><td>{key}</td><td>{enabled ? 'Enabled' : 'Disabled'}</td></tr>)}
        </AdminTable>
      </AdminPanel>
    </div>
  );
}
