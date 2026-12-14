import type { AppManifest } from '../types';
import { TOOL_REGISTRY } from '@docconv/tool-registry';

export const toolsApp = {
  key: 'tools',
  name: 'Document Tools',
  description: 'Process documents and files.',
  status: 'ACTIVE',
  defaultEnabled: true,
  deploymentFlag: 'publicTools',
  permissions: [
    { key: 'tools.files.upload', description: 'Upload or paste a file', defaultFor: ['member', 'viewer'] },
    { key: 'tools.files.read', description: 'List and download files', defaultFor: ['member', 'viewer'] },
    { key: 'tools.files.delete', description: 'Delete a file', defaultFor: ['member', 'viewer'] },
    {
      key: 'tools.conversions.create',
      description: 'Start a document conversion',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'tools.conversions.read',
      description: 'View conversion progress and download results',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'tools.conversions.cancel',
      description: 'Cancel a document conversion',
      defaultFor: ['member', 'viewer'],
    },
    // Browser-only tools use this permission in the client. Server tools also check it at execution.
    ...Object.values(TOOL_REGISTRY).map((tool) => ({
      key: `tools.run.${tool.slug}` as const,
      description: tool.title,
      defaultFor: ['member', 'viewer'] as const,
    })),
  ],
  nav: [
    { label: 'Tools', href: '/app/tools', icon: 'Wrench', permission: 'tools.files.read', area: 'app' },
    { label: 'Document Studio', href: '/app/editor', icon: 'PenTool', permission: 'tools.files.read', area: 'app' },
    { label: 'History', href: '/app/history', icon: 'History', permission: 'tools.conversions.read', area: 'app' },
  ],
} as const satisfies AppManifest;
