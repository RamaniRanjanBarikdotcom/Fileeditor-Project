import type { AppManifest } from '../types';

export const assistantApp = {
  key: 'assistant',
  name: 'AI Assistant',
  description: 'Use assistant projects, conversations, and memory.',
  status: 'ACTIVE',
  defaultEnabled: true,
  permissions: [
    { key: 'assistant.projects.read', description: 'View assistant projects', defaultFor: ['member', 'viewer'] },
    {
      key: 'assistant.projects.manage',
      description: 'Create, edit, and archive assistant projects',
      defaultFor: ['member'],
    },
    {
      key: 'assistant.chat.use',
      description: 'Read, create, and use personal assistant conversations',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'assistant.memories.read', description: 'View project memories', defaultFor: ['member', 'viewer'] },
    {
      key: 'assistant.memories.manage',
      description: 'Create, update, pin, and remove project memories',
      defaultFor: ['member'],
    },
    { key: 'assistant.memories.manage_others', description: 'Edit or remove memories authored by another member' },
  ],
  nav: [
    { label: 'Assistant', href: '/app/assistant', icon: 'MessageSquare', permission: 'assistant.projects.read', area: 'app' },
    { label: 'Memory', href: '/app/memory', icon: 'Brain', permission: 'assistant.memories.read', area: 'app' },
  ],
} as const satisfies AppManifest;
