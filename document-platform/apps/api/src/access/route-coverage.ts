import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { ALL_PERMISSIONS, APP_MANIFESTS } from '@docconv/app-registry';
import type { FeatureFlags } from '../feature-flags/feature-flags.service';
import { ACCESS_RULE, type AccessRule } from './decorators';

export const API_PREFIX = 'api/v1';

interface AccessRoute {
  method: string;
  path: string;
  handler: string;
  rule: AccessRule | undefined;
}

function paths(metadata: string | string[] | undefined): string[] {
  return Array.isArray(metadata) ? metadata : [metadata ?? ''];
}

export function discoverAccessRoutes(discovery: DiscoveryService): AccessRoute[] {
  const scanner = new MetadataScanner();
  const routes: AccessRoute[] = [];
  for (const { metatype } of discovery.getControllers()) {
    if (!metatype) continue;
    const controllerPaths = paths(Reflect.getMetadata(PATH_METADATA, metatype));
    for (const name of scanner.getAllMethodNames(metatype.prototype)) {
      const handler = metatype.prototype[name];
      const method: RequestMethod | undefined = Reflect.getMetadata(METHOD_METADATA, handler);
      if (method === undefined) continue;
      const rule: AccessRule | undefined = Reflect.getMetadata(ACCESS_RULE, handler)
        ?? Reflect.getMetadata(ACCESS_RULE, metatype);
      for (const controllerPath of controllerPaths) {
        for (const handlerPath of paths(Reflect.getMetadata(PATH_METADATA, handler))) {
          const parts = [API_PREFIX, controllerPath, handlerPath]
            .map((part) => part.replace(/^\/+|\/+$/g, '')).filter(Boolean);
          routes.push({
            method: RequestMethod[method],
            path: '/' + parts.join('/'),
            handler: `${metatype.name}.${name}`,
            rule,
          });
        }
      }
    }
  }
  return routes.sort((left, right) => {
    const a = `${left.path} ${left.method} ${left.handler}`;
    const b = `${right.path} ${right.method} ${right.handler}`;
    return a < b ? -1 : Number(a > b);
  });
}

export function assertAccessRouteCoverage(
  routes: readonly AccessRoute[],
  flags: FeatureFlags,
  catalog = ALL_PERMISSIONS,
): void {
  const errors: string[] = [];
  for (const { method, path, handler, rule } of routes) {
    const label = `${method} ${path} (${handler})`;
    if (!rule) {
      errors.push(`${label}: no access rule`);
      continue;
    }
    const permitsAnonymous = rule.kind === 'public' || ('optionalAuth' in rule && rule.optionalAuth);
    const namespace = path.split('/')[3];
    if (permitsAnonymous && (namespace === 'tenant' || namespace === 'platform')) {
      errors.push(`${label}: allows anonymous access in the ${namespace} namespace`);
    }
    if (rule.kind === 'permission') {
      if (!rule.keys.length) errors.push(`${label}: no permission keys`);
      for (const key of rule.keys) {
        const permission = catalog.get(key);
        if (!permission) errors.push(`${label}: unknown permission ${key}`);
        else if (permission.deprecated) errors.push(`${label}: deprecated permission ${key}`);
      }
    }
  }
  for (const app of APP_MANIFESTS) {
    if (app.deploymentFlag && !Object.hasOwn(flags, app.deploymentFlag)) {
      errors.push(`App ${app.key}: unknown deployment flag ${app.deploymentFlag}`);
    }
  }
  if (errors.length) throw new Error(`Access route coverage failed:\n${errors.join('\n')}`);
}

export function renderAccessRouteMap(routes: readonly AccessRoute[]): string {
  const heading = [
    '# API access route map',
    '',
    'Generated from Nest controller metadata by `apps/api/test/access-route-coverage.test.cjs`.',
    '',
    '| Method | Path | Rule | Keys or resolver | Handler |',
    '|---|---|---|---|---|',
  ];
  const rows = routes.map(({ method, path, handler, rule }) => {
    let label: string = rule?.kind ?? 'missing';
    if (rule?.kind === 'permission') label += ` (${rule.mode})`;
    if (rule && 'optionalAuth' in rule && rule.optionalAuth) label += ', optional auth';
    if (rule?.kind === 'authenticated') {
      if (rule.acceptRefreshSession) label += ', refresh session accepted';
      if (!rule.allowDuringImpersonation) label += ', impersonation blocked';
    }
    const keys = rule?.kind === 'permission' ? rule.keys : rule?.kind === 'dynamic' ? [rule.resolver.name] : [];
    return `| ${method} | \`${path.replaceAll('|', '\\|')}\` | ${label} | ${keys.map((key) => `\`${key}\``).join(', ') || '—'} | \`${handler}\` |`;
  });
  return [...heading, ...rows, ''].join('\n');
}
