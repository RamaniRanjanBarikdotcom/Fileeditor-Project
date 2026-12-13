import type { AppManifest } from '../types';

export const invoiceApp = {
  key: 'invoice',
  name: 'Invoice Studio',
  description: 'Manage invoicing and related financial records.',
  status: 'ACTIVE',
  defaultEnabled: true,
  deploymentFlag: 'invoicing',
  saasProductSlug: 'invoice-studio',
  permissions: [
    {
      key: 'invoice.businesses.read',
      description: 'View invoice business profiles and reference data',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'invoice.businesses.manage', description: 'Manage business profiles, logos, and signatures' },
    { key: 'invoice.contacts.read', description: 'View invoice contacts', defaultFor: ['member', 'viewer'] },
    {
      key: 'invoice.contacts.manage',
      description: 'Create, edit, and archive invoice contacts',
      defaultFor: ['member'],
    },
    {
      key: 'invoice.contacts.import_export',
      description: 'Import invoice contacts from CSV',
      defaultFor: ['member'],
    },
    {
      key: 'invoice.contacts.export',
      description: 'Export invoice contacts to CSV',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'invoice.items.read', description: 'View the invoice item catalog', defaultFor: ['member', 'viewer'] },
    {
      key: 'invoice.items.manage',
      description: 'Create, edit, and archive invoice items',
      defaultFor: ['member'],
    },
    { key: 'invoice.items.import_export', description: 'Import invoice items from CSV', defaultFor: ['member'] },
    { key: 'invoice.items.export', description: 'Export invoice items to CSV', defaultFor: ['member', 'viewer'] },
    {
      key: 'invoice.documents.read',
      description: 'View invoice documents and download their PDFs',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'invoice.documents.create',
      description: 'Create, edit, preview, convert, and delete drafts',
      defaultFor: ['member'],
    },
    {
      key: 'invoice.documents.issue',
      description: 'Issue an invoice and assign its final number',
      defaultFor: ['member'],
    },
    { key: 'invoice.documents.void', description: 'Void an issued invoice', risk: 'HIGH' },
    {
      key: 'invoice.purchases.manage',
      description: 'Issue purchase documents',
      defaultFor: ['member'],
      planFeature: 'purchasing',
    },
    {
      key: 'invoice.purchases.prepare',
      description: 'Prepare and edit draft purchase documents',
      defaultFor: ['member'],
    },
    { key: 'invoice.payments.record', description: 'Record invoice payments', defaultFor: ['member'] },
    { key: 'invoice.payments.delete', description: 'Delete a payment from an invoice', risk: 'HIGH' },
    {
      key: 'invoice.documents.share',
      description: 'Create or revoke invoice share links',
      defaultFor: ['member'],
    },
    { key: 'invoice.documents.email', description: 'Send an invoice by email', defaultFor: ['member'] },
    {
      key: 'invoice.recurring.read',
      description: 'View recurring invoice profiles',
      defaultFor: ['member', 'viewer'],
    },
    {
      key: 'invoice.recurring.manage',
      description: 'Manage and run recurring invoices',
      defaultFor: ['member'],
    },
    {
      key: 'invoice.reports.read',
      description: 'View and download invoice reports',
      defaultFor: ['member', 'viewer'],
    },
    { key: 'invoice.usage.read', description: 'View invoice usage', defaultFor: ['member', 'viewer'] },
  ],
  nav: [
    { label: 'Invoice Studio', href: '/app/invoices', icon: 'Receipt', permission: 'invoice.documents.read', area: 'app' },
  ],
} as const satisfies AppManifest;
