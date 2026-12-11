import {
  entitlementLimit, monthlyPeriod, positiveAmount,
  type AuditEvent, type EntitlementValue, type PlatformRequest, type PlatformSdk, type Principal,
} from './contracts';
import { AuthenticationRequiredError, IdempotencyConflictError, InsufficientCreditsError, PlanLimitError } from './errors';

const compound = (...items: string[]) => JSON.stringify(items);

export class MemoryPlatformSdk implements PlatformSdk {
  private readonly sessions = new Map<string, Principal>();
  private readonly grants = new Map<string, EntitlementValue>();
  private readonly counters = new Map<string, number>();
  private readonly usageEvents = new Map<string, string>();
  private readonly balances = new Map<string, number>();
  private readonly creditEvents = new Map<string, string>();
  private readonly flagsByContext = new Set<string>();
  readonly notifications: { orgId: string; template: string; data: Record<string, unknown> }[] = [];
  readonly auditEvents: AuditEvent[] = [];

  constructor(private readonly clock: () => Date = () => new Date()) {}

  setSession(token: string, principal: Principal) {
    this.sessions.set(token, structuredClone(principal));
  }

  setEntitlement(orgId: string, key: string, value: EntitlementValue) {
    this.grants.set(compound(orgId, key), value);
  }

  setCreditBalance(orgId: string, balance: number) {
    if (balance !== 0) positiveAmount(balance);
    this.balances.set(orgId, balance);
  }

  setFlag(flag: string, orgId = '', userId = '') {
    this.flagsByContext.add(compound(flag, orgId, userId));
  }

  private snapshot(orgId: string, key: string) {
    const { start, end } = monthlyPeriod(this.clock());
    const counter = compound(orgId, key, start.toISOString());
    return {
      counter, used: this.counters.get(counter) ?? 0,
      limit: entitlementLimit(this.grants.get(compound(orgId, key))), resetsAt: end,
    };
  }

  private duplicate(events: Map<string, string>, event: string, payload: string) {
    if (!event.trim()) throw new RangeError('Idempotency key required.');
    const existing = events.get(event);
    if (existing === undefined) return false;
    if (existing !== payload) throw new IdempotencyConflictError();
    return true;
  }

  readonly auth = {
    requireUser: async (request: PlatformRequest) => {
      const header = request.headers?.authorization;
      const value = typeof header === 'string' ? /^Bearer (\S+)$/i.exec(header)?.[1] : undefined;
      const principal = value ? this.sessions.get(value) : undefined;
      if (!principal) throw new AuthenticationRequiredError();
      return structuredClone(principal);
    },
  };

  readonly entitlements = {
    has: async (orgId: string, key: string) => this.snapshot(orgId, key).limit !== 0,
    limit: async (orgId: string, key: string) => this.snapshot(orgId, key).limit,
    require: async (orgId: string, key: string, amount = 1) => {
      positiveAmount(amount);
      const { used, limit } = this.snapshot(orgId, key);
      if (limit !== 'unlimited' && amount > limit - used) throw new PlanLimitError(key, limit);
    },
  };

  readonly usage = {
    record: async (orgId: string, key: string, amount: number, event: string) => {
      positiveAmount(amount);
      const payload = JSON.stringify([orgId, key, amount]);
      if (this.duplicate(this.usageEvents, event, payload)) return;
      const { used, limit, counter } = this.snapshot(orgId, key);
      if (limit !== 'unlimited' && amount > limit - used) throw new PlanLimitError(key, limit);
      positiveAmount(used + amount);
      this.counters.set(counter, used + amount);
      this.usageEvents.set(event, payload);
    },
    current: async (orgId: string, key: string) => {
      const { used, limit, resetsAt } = this.snapshot(orgId, key);
      return { used, limit, resetsAt };
    },
  };

  readonly credits = {
    balance: async (orgId: string) => this.balances.get(orgId) ?? 0,
    consume: async (orgId: string, amount: number, reason: string, event: string) => {
      positiveAmount(amount);
      const payload = JSON.stringify([orgId, amount, reason]);
      if (this.duplicate(this.creditEvents, event, payload)) return;
      const balance = this.balances.get(orgId) ?? 0;
      if (amount > balance) throw new InsufficientCreditsError(balance, amount);
      this.balances.set(orgId, balance - amount);
      this.creditEvents.set(event, payload);
    },
  };

  readonly notify = {
    send: async (orgId: string, template: string, data: Record<string, unknown>) => {
      this.notifications.push(structuredClone({ orgId, template, data }));
    },
  };
  readonly audit = { log: async (event: AuditEvent) => { this.auditEvents.push(structuredClone(event)); } };
  readonly flags = {
    enabled: async (flag: string, context?: { orgId?: string; userId?: string }) =>
      this.flagsByContext.has(compound(flag, '', '')) ||
      this.flagsByContext.has(compound(flag, context?.orgId ?? '', '')) ||
      this.flagsByContext.has(compound(flag, context?.orgId ?? '', context?.userId ?? '')),
  };
}
