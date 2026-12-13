import type { AppManifest } from '../types';

export const blogApp = {
  key: 'blog',
  name: 'Blog Studio',
  description: 'Create, publish, and manage blog content.',
  status: 'ACTIVE',
  defaultEnabled: true,
  deploymentFlag: 'blogStudio',
  saasProductSlug: 'blog-studio-addon',
  permissions: [
    {
      key: 'blog.generate',
      description: 'Start, cancel, or rerun blog generation',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'blog.posts.read',
      description: 'View blog posts and their generation and export status',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'blog.posts.edit', description: 'Edit a blog post', defaultFor: ['member', 'viewer'] },
    { key: 'blog.posts.delete', description: 'Delete a blog post', defaultFor: ['member', 'viewer'] },
    { key: 'blog.posts.export', description: 'Export a blog post', defaultFor: ['member', 'viewer'] },
    {
      key: 'blog.images.generate',
      description: 'Generate images for a blog post',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'blog.images.manage', description: 'Feature or remove blog images', defaultFor: ['member', 'viewer'] },
    { key: 'blog.publish', description: 'Publish a blog post', defaultFor: ['member', 'viewer'] },
    {
      key: 'blog.remote_posts.read',
      description: 'View posts on publishing destinations',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'blog.remote_posts.manage',
      description: 'Edit or delete remote posts',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'blog.schedules.read', description: 'View blog schedules', defaultFor: ['member', 'viewer'] },
    {
      key: 'blog.schedules.manage',
      description: 'Create, update, import, and cancel blog schedules',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'blog.destinations.read',
      description: 'View destinations and categories',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'blog.destinations.manage',
      description: 'Manage or sync destinations, categories, and mappings',
      risk: 'HIGH',
    },
    {
      key: 'blog.providers.read',
      description: 'View providers with credentials masked',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'blog.providers.manage', description: 'Create, test, and edit provider configuration', risk: 'HIGH' },
    { key: 'blog.prompts.read', description: 'View prompt templates', defaultFor: ['member', 'viewer'] },
    { key: 'blog.prompts.manage', description: 'Manage prompt templates' },
    {
      key: 'blog.products.read',
      description: 'View product collections and products',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'blog.products.manage',
      description: 'Manage product collections and products',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'blog.settings.read', description: 'View Blog Studio settings', defaultFor: ['member', 'viewer'] },
    { key: 'blog.settings.manage', description: 'Change Blog Studio settings' },
    { key: 'blog.usage.read', description: 'View Blog Studio usage', defaultFor: ['member', 'viewer'] },
    { key: 'blog.analytics.read', description: 'View Blog Studio analytics', defaultFor: ['member', 'viewer'] },
    { key: 'blog.logs.read', description: 'View Blog Studio logs', defaultFor: ['member', 'viewer'] },
    {
      key: 'blog.notifications.read',
      description: 'View notifications and mark them as read',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'blog.billing.checkout',
      description: 'Start checkout for the Blog Studio add-on',
      defaultFor: ['member', 'viewer'],
      risk: 'HIGH',
      blockedDuringImpersonation: true,
    },
  ],
  nav: [
    { label: 'Blog Studio', href: '/app/blog-studio', icon: 'FileText', permission: 'blog.posts.read', area: 'app' },
  ],
} as const satisfies AppManifest;
