import { AsyncLocalStorage } from 'node:async_hooks';

export interface LogContext {
  product: string;
  orgId?: string | null;
  jobId?: string | null;
  requestId?: string | null;
}

const context = new AsyncLocalStorage<LogContext>();

export function runWithLogContext<T>(fields: LogContext, callback: () => T): T {
  return context.run(fields, callback);
}

export function getLogContext(): LogContext | undefined {
  return context.getStore();
}

export function updateLogContext(fields: Partial<LogContext>) {
  const current = context.getStore();
  if (current) Object.assign(current, fields);
}
