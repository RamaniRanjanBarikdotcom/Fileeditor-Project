import type { AppManifest } from '../types';

export const storeApp = {
  key: 'store',
  name: 'Software Store',
  description: 'Manage software purchases, downloads, and licenses.',
  status: 'ACTIVE',
  defaultEnabled: true,
  permissions: [
    {
      key: 'store.cart.use',
      description: 'Manage your cart and start checkout',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'store.orders.read', description: 'View your orders', defaultFor: ['member', 'viewer'] },
    { key: 'store.licenses.read', description: 'View your software licenses', defaultFor: ['member', 'viewer'] },
    {
      key: 'store.licenses.manage_devices',
      description: 'Deactivate licensed devices',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'store.downloads.use',
      description: 'View your library and download purchased software',
      defaultFor: ['member', 'viewer'],
    },
  ],
  nav: [
    { label: 'Library', href: '/app/library', icon: 'Library', permission: 'store.downloads.use', area: 'app',
      deploymentFlagsAny: ['storeCheckout'] },
    { label: 'Software Store', href: '/software', icon: 'ShoppingBag', permission: 'store.cart.use', area: 'app',
      deploymentFlagsAny: ['storeCheckout'] },
  ],
} as const satisfies AppManifest;
