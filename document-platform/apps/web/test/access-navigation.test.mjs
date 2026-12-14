import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleNavigation, activeNavigationItem } from '../src/lib/access-navigation.ts';

const apps = [{ key: 'core' }, { key: 'invoice' }, { key: 'platform' }, { key: 'store' }];
const member = { apps, permissions: ['tenant.settings.read', 'tenant.members.read', 'invoice.documents.read', 'store.downloads.use'],
  platformPermissions: [] };

test('menus combine app access, permission, deployment flags, and discoverability', () => {
  assert.deepEqual(visibleNavigation(member, 'tenant-admin', {}).map(({ label }) => label), []);
  assert.ok(visibleNavigation(member, 'app', {}).some(({ label }) => label === 'Invoice Studio'));
  assert.ok(!visibleNavigation({ ...member, apps: apps.filter(({ key }) => key !== 'invoice') }, 'app', {})
    .some(({ label }) => label === 'Invoice Studio'));
  assert.ok(!visibleNavigation(member, 'app', {}).some(({ label }) => label === 'Library'));
  assert.ok(visibleNavigation(member, 'app', { storeCheckout: true }).some(({ label }) => label === 'Library'));
  const owner = { ...member, permissions: [...member.permissions, 'tenant.members.invite'] };
  assert.deepEqual(visibleNavigation(owner, 'tenant-admin', {}).map(({ label }) => label), ['Team']);
  const support = { ...member, platformPermissions: ['platform.tenants.read'] };
  assert.deepEqual(visibleNavigation(support, 'platform', {}).map(({ label }) => label), ['Tenants']);
});

test('menu highlighting selects the most specific path', () => {
  const items = [{ href: '/app' }, { href: '/app/settings' }, { href: '/app/settings/team' }];
  assert.equal(activeNavigationItem(items, '/app/settings/team/123'), '/app/settings/team');
  assert.equal(activeNavigationItem(items, '/app/settings'), '/app/settings');
  assert.equal(activeNavigationItem(items, '/app/other'), undefined);
});
