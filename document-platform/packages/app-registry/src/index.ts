import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { assistantApp } from './apps/assistant';
import { blogApp } from './apps/blog';
import { coreApp } from './apps/core';
import { inventoryApp } from './apps/inventory';
import { invoiceApp } from './apps/invoice';
import { notesApp } from './apps/notes';
import { platformApp } from './apps/platform';
import { storeApp } from './apps/store';
import { toolsApp } from './apps/tools';
import type { AppManifest, PermissionDefinition } from './types';

export type { AppManifest, NavItem, PermissionDefinition, PermissionScope, TemplateRole } from './types';

const manifests = [
  platformApp, coreApp, toolsApp, blogApp, invoiceApp, inventoryApp, assistantApp, storeApp, notesApp,
] as const satisfies readonly AppManifest[];

export const APP_MANIFESTS: readonly AppManifest[] = manifests;
export type PermissionKey = (typeof manifests)[number]['permissions'][number]['key'];

type CatalogPermission = PermissionDefinition & { appKey: string };

const catalog = new Map<string, CatalogPermission>();
for (const app of APP_MANIFESTS) {
  for (const permission of app.permissions) {
    if (catalog.has(permission.key)) throw new Error(`Duplicate permission: ${permission.key}`);
    catalog.set(permission.key, { ...permission, scope: permission.scope ?? 'TENANT', appKey: app.key });
  }
}

export const ALL_PERMISSIONS: ReadonlyMap<string, CatalogPermission> = catalog;
export const PERMISSION_KEYS: readonly PermissionKey[] = manifests.flatMap((app) =>
  app.permissions.map((permission) => permission.key),
);

export function getPermission(key: string): CatalogPermission {
  const permission = ALL_PERMISSIONS.get(key);
  if (!permission) throw new Error(`Unknown permission: ${key}`);
  return permission;
}

function sortObjectKeys(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) =>
    left < right ? -1 : Number(left > right),
  ));
}

export const MANIFEST_HASH = bytesToHex(sha256(JSON.stringify(APP_MANIFESTS, sortObjectKeys)));
