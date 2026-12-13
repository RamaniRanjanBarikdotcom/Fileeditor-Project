import type { AppManifest } from '../types';

export const inventoryApp = {
  key: 'inventory',
  name: 'Inventory',
  description: 'Track stock, warehouses, and goods receipts.',
  status: 'ACTIVE',
  defaultEnabled: true,
  deploymentFlag: 'inventory',
  saasProductSlug: 'invoice-studio',
  permissions: [
    { key: 'inventory.warehouses.read', description: 'View warehouses', defaultFor: ['member', 'viewer'] },
    { key: 'inventory.warehouses.manage', description: 'Create, edit, and archive warehouses' },
    {
      key: 'inventory.stock.read',
      description: 'View stock levels and movements',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'inventory.stock.adjust', description: 'Record stock adjustments', defaultFor: ['member'] },
    { key: 'inventory.stock.transfer', description: 'Transfer stock between warehouses', defaultFor: ['member'] },
    { key: 'inventory.stock.reconcile', description: 'Reconcile stock levels against the movement ledger' },
    { key: 'inventory.receipts.read', description: 'View goods receipts', defaultFor: ['member', 'viewer'] },
    {
      key: 'inventory.receipts.manage',
      description: 'Post goods receipts for purchased items',
      defaultFor: ['member'],
      planFeature: 'purchasing',
    },
    { key: 'inventory.receipts.cancel', description: 'Cancel a posted goods receipt', risk: 'HIGH' },
  ],
  nav: [
    { label: 'Stock', href: '/app/invoices/stock', icon: 'Boxes', permission: 'inventory.stock.read', area: 'app' },
  ],
} as const satisfies AppManifest;
