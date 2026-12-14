import { HttpException, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALL_PERMISSIONS } from '@docconv/app-registry';
import type { Response } from 'express';
import { auditRoutePath } from './audit-request';
import { tap, type Observable } from 'rxjs';
import { ACCESS_AUDIT, ACCESS_RULE, type AccessRule, type AuditOptions } from '../access/decorators';
import { RESOLVED_ACCESS_KEYS, type AccessRequest } from '../access/guards/access-request';
import { RequestContext } from '../access/request-context';
import { AuditService } from './audit.service';

const writes = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector, private readonly audit: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<AccessRequest>();
    const annotation = this.reflector.get<AuditOptions>(ACCESS_AUDIT, context.getHandler());
    if (!annotation && !writes.has(request.method) && !RequestContext.access()?.isSuperAdmin) return next.handle();

    const rule = this.reflector.getAllAndOverride<AccessRule>(ACCESS_RULE, [context.getHandler(), context.getClass()]);
    const permissionKey = (request[RESOLVED_ACCESS_KEYS] ?? (rule?.kind === 'permission' ? rule.keys : []))[0];
    const resourceId = request.params[annotation?.resourceParam ?? 'id'];
    const body: unknown = request.body;
    const metadataJson = annotation?.capture?.length && body && typeof body === 'object'
      ? Object.fromEntries(annotation.capture.filter((key) => Object.hasOwn(body, key))
          .map((key) => [key, Reflect.get(body, key)]))
      : undefined;
    const action = annotation?.action ?? permissionKey ?? `http.${context.getClass().name}.${context.getHandler().name}`;
    const capture = (statusCode: number, outcome: 'ALLOWED' | 'FAILED') => this.audit.enqueue({
      category: 'ACTIVITY', action, outcome, statusCode, permissionKey,
      appKey: permissionKey && ALL_PERMISSIONS.get(permissionKey)?.appKey,
      resourceType: annotation?.resourceType,
      resourceId: typeof resourceId === 'string' ? resourceId : undefined,
      httpMethod: request.method,
      path: auditRoutePath(request),
      metadataJson,
    });
    return next.handle().pipe(tap({
      complete: () => capture(context.switchToHttp().getResponse<Response>().statusCode, 'ALLOWED'),
      error: (error: unknown) => capture(error instanceof HttpException ? error.getStatus() : 500, 'FAILED'),
    }));
  }
}
