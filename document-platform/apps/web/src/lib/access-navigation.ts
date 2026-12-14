import { APP_MANIFESTS, type NavItem } from '@docconv/app-registry';
import type { AccessSnapshot } from './access-state';

type MenuAccess = Pick<AccessSnapshot, 'permissions' | 'platformPermissions'> & { apps: readonly { key: string }[] };

export function visibleNavigation(access: MenuAccess | null, area: NavItem['area'], flags: Readonly<Record<string, boolean>>) {
  if (!access) return [];
  const permissions = new Set([...access.permissions, ...access.platformPermissions]);
  const apps = new Set(access.apps.map(({ key }) => key));
  return APP_MANIFESTS.flatMap((app) => apps.has(app.key) && app.status !== 'RETIRED' &&
    (!app.deploymentFlag || flags[app.deploymentFlag] !== false) ?
    (app.nav ?? []).filter((item) => item.area === area && permissions.has(item.permission) &&
      (!item.discoverWithAny || item.discoverWithAny.some((key) => permissions.has(key))) &&
      (!item.deploymentFlagsAny || item.deploymentFlagsAny.some((flag) => flags[flag] === true))) : []);
}

export function activeNavigationItem(items: readonly { href: string }[], pathname: string): string | undefined {
  const matches = items.filter(({ href }) => pathname === href || (href !== '/app' && pathname.startsWith(`${href}/`)));
  return matches.reduce<string | undefined>((best, { href }) => href.length > (best?.length ?? 0) ? href : best, undefined);
}
