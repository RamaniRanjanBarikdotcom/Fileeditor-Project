import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma, type PrismaClient } from '@prisma/client';

export interface DatabaseScope {
  tenantId?: string | null;
  bypass?: boolean;
}

type TransactionOptions = { isolationLevel?: Prisma.TransactionIsolationLevel; maxWait?: number; timeout?: number };
type ScopeQuery = Prisma.PrismaPromise<unknown>;
type RawClient = Pick<PrismaClient, '$queryRaw' | '$queryRawUnsafe'>;

export function scopedPrisma<Client extends PrismaClient>(
  base: Client,
  currentScope: () => DatabaseScope,
  prepare?: (client: RawClient) => ScopeQuery,
): Client {
  const insideBatch = new AsyncLocalStorage<boolean>();

  const contextQueries = (client: RawClient): ScopeQuery[] => {
    const current = currentScope();
    const scope = client.$queryRaw`
      SELECT set_config('app.tenant_id', ${current.tenantId ?? ''}, true),
             set_config('app.bypass_rls', ${current.bypass ? 'on' : 'off'}, true)
    `;
    return prepare ? [prepare(client), scope] : [scope];
  };

  const extended = base.$extends({
    name: 'tenant-row-isolation',
    query: {
      async $allOperations({ args, query }) {
        if (insideBatch.getStore()) return query(args);
        const context = contextQueries(base);
        const values = await base.$transaction([...context, query(args)]);
        return values[context.length];
      },
    },
  });

  return new Proxy(base, {
    get(target, property, receiver) {
      if (property === '$transaction') {
        return (
          work: readonly ScopeQuery[] | ((client: Prisma.TransactionClient) => Promise<unknown>),
          options?: TransactionOptions,
        ) => {
          if (typeof work === 'function') {
            return target.$transaction(async (tx) => {
              for (const context of contextQueries(tx)) await context;
              return work(tx);
            }, options);
          }
          const context = contextQueries(target);
          return insideBatch.run(true, async () => {
            const values = await target.$transaction([...context, ...work], options);
            return values.slice(context.length);
          });
        };
      }
      if (property in extended) return Reflect.get(extended, property, extended);
      return Reflect.get(target, property, receiver);
    },
  });
}
