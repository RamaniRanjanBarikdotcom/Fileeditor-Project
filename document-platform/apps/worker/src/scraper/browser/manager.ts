import { randomUUID } from 'node:crypto';
import type { BrowserContextConfig, BrowserContextHandle, BrowserLaunchConfig, BrowserProvider, BrowserSession } from './contract';

export interface ManagerOptions {
  provider: BrowserProvider;
  launch: BrowserLaunchConfig;
  /** Contexts (one per task) open at the same time. */
  maxContexts: number;
  /** Tasks allowed to wait for a context; more are refused as busy. */
  maxWaiting: number;
  /** Recycle the browser process after this many tasks or this long (when idle). */
  recycleAfterTasks: number;
  recycleAfterMs: number;
  /** How long close may take before the process is killed. */
  closeTimeoutMs: number;
}

export const DEFAULT_MANAGER = { maxContexts: 2, maxWaiting: 8, recycleAfterTasks: 50, recycleAfterMs: 30 * 60_000, closeTimeoutMs: 5_000 };

export class BrowserBusyError extends Error {
  readonly code = 'BROWSER_BUSY';
}
export class BrowserUnavailableError extends Error {
  readonly code = 'BROWSER_UNAVAILABLE';
}
export class LeaseOwnerError extends Error {
  readonly code = 'LEASE_OWNER_MISMATCH';
}

/** A context lent to one task of one workspace. It is never reused: release closes it. */
export interface ContextLease {
  readonly id: string;
  readonly orgId: string;
  readonly taskId: string;
  readonly context: BrowserContextHandle;
  readonly session: BrowserSession;
}

export interface ManagerHealth {
  state: 'idle' | 'ready' | 'down';
  provider: string;
  version?: string;
  activeContexts: number;
  waiting: number;
  launches: number;
  crashes: number;
  tasksSinceLaunch: number;
  /** The browser process, when the provider knows it (internal; the service does not publish it). */
  pid?: number;
}

const withTimeout = <T>(work: Promise<T>, ms: number) => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timed out')), ms);
  work.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
});

/**
 * One browser process per service, bounded contexts, one fresh context per task.
 * A crashed or disconnected browser is relaunched on the next lease; leases on the
 * old process fail (their task reports the crash). Recycling happens only when no
 * context is open. A lease records its workspace and can only be released by it.
 */
export class BrowserManager {
  private session?: BrowserSession;
  private launching?: Promise<BrowserSession>;
  private version?: string;
  private readonly leases = new Map<string, ContextLease>();
  private readonly waiters: Array<{ grant: () => void; reject: (error: Error) => void }> = [];
  private launchedAt = 0;
  private tasksSinceLaunch = 0;
  private launches = 0;
  private crashes = 0;
  private closing = false;

  constructor(private readonly options: ManagerOptions) {}

  /** Launches the browser now (otherwise the first lease does). */
  async start(): Promise<void> {
    await this.ensureSession();
  }

  private async ensureSession(): Promise<BrowserSession> {
    if (this.closing) throw new BrowserUnavailableError('The browser service is shutting down.');
    if (this.session?.connected()) return this.session;
    this.session = undefined;
    if (!this.launching) {
      this.launching = (async () => {
        const session = await this.options.provider.launch(this.options.launch);
        this.launches++;
        this.launchedAt = Date.now();
        this.tasksSinceLaunch = 0;
        this.version = await session.version().catch(() => undefined);
        session.onDisconnected(() => {
          if (this.session === session) {
            this.session = undefined;
            if (!this.closing) this.crashes++;
          }
        });
        this.session = session;
        return session;
      })().finally(() => { this.launching = undefined; });
    }
    try {
      return await this.launching;
    } catch {
      throw new BrowserUnavailableError('The browser could not be started.');
    }
  }

  /** Holds a slot for this owner at once, so concurrent callers can never overshoot maxContexts. */
  private reserve(owner: { orgId: string; taskId: string }): string {
    const id = randomUUID();
    this.leases.set(id, { id, orgId: owner.orgId, taskId: owner.taskId } as ContextLease);
    return id;
  }

  private async slot(owner: { orgId: string; taskId: string }, signal: AbortSignal): Promise<string> {
    if (this.leases.size < this.options.maxContexts) return this.reserve(owner);
    if (this.waiters.length >= this.options.maxWaiting) throw new BrowserBusyError('The browser is busy.');
    return new Promise<string>((resolve, reject) => {
      const onAbort = () => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
      };
      // The slot is reserved inside grant, synchronously, before the next waiter is considered.
      const waiter = { grant: () => { signal.removeEventListener('abort', onAbort); resolve(this.reserve(owner)); }, reject };
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
    });
  }

  /** A fresh, isolated context for one task of one workspace. */
  async acquireContext(owner: { orgId: string; taskId: string }, config: BrowserContextConfig, signal: AbortSignal): Promise<ContextLease> {
    signal.throwIfAborted();
    const id = await this.slot(owner, signal);
    try {
      signal.throwIfAborted();
      await this.recycleIfDue();
      const session = await this.ensureSession();
      signal.throwIfAborted();
      const context = await session.newContext(config);
      this.tasksSinceLaunch++;
      const lease: ContextLease = { id, orgId: owner.orgId, taskId: owner.taskId, context, session };
      this.leases.set(id, lease);
      return lease;
    } catch (error) {
      this.leases.delete(id);
      this.wake();
      throw error;
    }
  }

  /** Closes the lease's context. Only the workspace that holds the lease may release it. */
  async releaseContext(lease: ContextLease, orgId: string): Promise<void> {
    const held = this.leases.get(lease.id);
    if (!held) return;
    if (held.orgId !== orgId) throw new LeaseOwnerError('This browser context belongs to another workspace.');
    try {
      await withTimeout(held.context.close(), this.options.closeTimeoutMs);
    } catch {
      // A context that will not close means the process is unhealthy: kill it; the next lease relaunches.
      held.session.kill();
      if (this.session === held.session) this.session = undefined;
    } finally {
      this.leases.delete(lease.id);
      this.wake();
    }
  }

  private wake() {
    while (this.waiters.length && this.leases.size < this.options.maxContexts) this.waiters.shift()!.grant();
  }

  private async recycleIfDue() {
    const session = this.session;
    if (!session || this.leases.size > 1) return;
    const due = this.tasksSinceLaunch >= this.options.recycleAfterTasks || Date.now() - this.launchedAt >= this.options.recycleAfterMs;
    if (!due) return;
    this.session = undefined;
    await withTimeout(session.close(), this.options.closeTimeoutMs).catch(() => session.kill());
  }

  /** Kills the browser now (deadline overrun or a stuck process); open leases fail and the next one relaunches. */
  kill() {
    const session = this.session;
    this.session = undefined;
    session?.kill();
  }

  health(): ManagerHealth {
    return {
      state: this.session?.connected() ? 'ready' : this.launches ? 'down' : 'idle',
      provider: this.options.provider.id, ...(this.version && { version: this.version }),
      activeContexts: this.leases.size, waiting: this.waiters.length, launches: this.launches, crashes: this.crashes,
      tasksSinceLaunch: this.tasksSinceLaunch, ...(this.session?.pid() && { pid: this.session.pid() }),
    };
  }

  async shutdown(): Promise<void> {
    this.closing = true;
    for (const waiter of this.waiters.splice(0)) waiter.reject(new BrowserUnavailableError('The browser service is shutting down.'));
    for (const lease of this.leases.values()) {
      if (lease.context) await this.releaseContext(lease, lease.orgId).catch(() => undefined);
    }
    const session = this.session;
    this.session = undefined;
    if (session) await withTimeout(session.close(), this.options.closeTimeoutMs).catch(() => session.kill());
  }
}
