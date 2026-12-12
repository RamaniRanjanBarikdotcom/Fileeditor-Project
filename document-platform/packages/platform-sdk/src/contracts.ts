export type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
export type Limit = number | 'unlimited';
export type EntitlementValue = Limit | boolean;

export interface Principal {
  userId: string;
  orgId: string;
  roles: Role[];
}

export interface PlatformRequest {
  headers?: Record<string, string | string[] | undefined>;
  user?: unknown;
}

export interface AuditEvent {
  orgId: string;
  actorId?: string;
  action: string;
  resource?: string;
  metadata?: Record<string, unknown>;
}

export interface PlatformSdk {
  auth: { requireUser(request: PlatformRequest): Promise<Principal> };
  entitlements: {
    has(orgId: string, key: string): Promise<boolean>;
    limit(orgId: string, key: string): Promise<Limit>;
    require(orgId: string, key: string, amount?: number): Promise<void>;
  };
  usage: {
    record(orgId: string, key: string, amount: number, idempotencyKey: string): Promise<void>;
    current(orgId: string, key: string): Promise<{ used: number; limit: Limit; resetsAt: Date }>;
  };
  credits: {
    reserveMetered?(orgId: string, input: { key: string; units: number; credits: number; reason: string; requestId: string }): Promise<void>;
    consume(orgId: string, amount: number, reason: string, idempotencyKey: string): Promise<void>;
    balance(orgId: string): Promise<number>;
  };
  notify: { send(orgId: string, template: string, data: Record<string, unknown>, options?: { idempotencyKey?: string }): Promise<void> };
  audit: { log(event: AuditEvent): Promise<void> };
  flags: { enabled(flag: string, context?: { orgId?: string; userId?: string }): Promise<boolean> };
}

export function monthlyPeriod(now: Date) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month)),
    end: new Date(Date.UTC(year, month + 1)),
  };
}

export function positiveAmount(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new RangeError('The amount must be a positive safe integer.');
  }
}

export function entitlementLimit(value?: EntitlementValue): Limit {
  return typeof value === 'boolean' ? (value ? 'unlimited' : 0) : (value ?? 0);
}
