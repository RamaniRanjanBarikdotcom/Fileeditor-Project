import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { runWithLogContext } from '@docconv/logging';
import type { NextFunction, Request, Response } from 'express';
import type { AccessContext } from './access-context';

interface RequestStore {
  requestId: string;
  ip?: string;
  userAgent?: string;
  access?: AccessContext;
  actorType?: 'SYSTEM';
  organizationId?: string | null;
  userId?: string;
}

const storage = new AsyncLocalStorage<RequestStore>();
const uuid = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

function runInScope<T>(store: RequestStore, work: () => T): T {
  return storage.run(store, () => runWithLogContext(() => ({
    requestId: store.requestId,
    organizationId: store.access?.organizationId ?? store.organizationId ?? null,
    userId: store.access?.userId ?? store.userId ?? null,
  }), work));
}

export class RequestContext {
  static get(): RequestStore | undefined {
    return storage.getStore();
  }

  static access(): AccessContext | undefined {
    return storage.getStore()?.access;
  }

  static middleware(req: Request, res: Response, next: NextFunction): void {
    const incomingId = req.get('X-Request-Id');
    const requestId = incomingId && uuid.test(incomingId) ? incomingId : randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Access-Version', '0.0');
    runInScope({ requestId, ip: req.ip, userAgent: req.get('User-Agent') }, next);
  }

  static runAsSystem<T>(
    organizationId: string | null, fn: () => Promise<T>,
    details: { access?: AccessContext; userId?: string; requestId?: string } = {},
  ): Promise<T> {
    return runInScope({
      ...details, requestId: details.requestId ?? randomUUID(), actorType: 'SYSTEM', organizationId,
    }, fn);
  }
}
