import type { AppManifest } from '../types';

/**
 * Internal proof app for the sub-application checklist (plan §17, ACC-802).
 * It is off for every tenant until a platform administrator enables it and is
 * never served in production because its deployment flag is development-only.
 */
export const notesApp = {
  key: 'notes',
  name: 'Team Notes',
  description: 'Internal demonstration app for shared workspace notes.',
  status: 'BETA',
  defaultEnabled: false,
  deploymentFlag: 'notesDemo',
  permissions: [
    { key: 'notes.notes.read', description: 'View workspace notes', defaultFor: ['member', 'viewer'] },
    { key: 'notes.notes.manage', description: 'Create and edit workspace notes', defaultFor: ['member'] },
    { key: 'notes.notes.delete', description: 'Delete workspace notes', risk: 'HIGH' },
  ],
  nav: [{ label: 'Team Notes', href: '/app/notes', icon: 'FileText', permission: 'notes.notes.read', area: 'app' }],
} as const satisfies AppManifest;
