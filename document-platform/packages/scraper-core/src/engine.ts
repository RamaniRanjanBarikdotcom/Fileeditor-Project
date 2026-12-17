import type { EngineCapability } from './capabilities';
import {
  engineDefinitionSchema, type AccessPolicy, type EngineDefinition, type EngineExecutionResult, type ExtractionMode,
  type ExtractionRequest, type ExtractionTarget, type JobContext, type ResourceBudget, type TargetClassification,
} from './contracts';

/**
 * Everything an engine may use. Built by the server for one execution; engines
 * never read tenant identity or limits from the request itself.
 * No HTTP client, browser or database type appears here: engines receive their
 * runtime dependencies through their own constructors.
 */
export interface EngineContext {
  readonly job: JobContext;
  readonly policy: AccessPolicy;
  /** Effective budget: administrator limits narrowed by the request. */
  readonly budget: ResourceBudget;
  readonly classification: TargetClassification;
  /** Aborted on cancellation or when the deadline passes. */
  readonly signal: AbortSignal;
  /** Epoch milliseconds after which the engine must stop. */
  readonly deadline: number;
}

export interface EngineSupportResult {
  supported: boolean;
  reason: string;
  missingCapabilities?: EngineCapability[];
}

export interface EngineHealthResult {
  status: 'healthy' | 'degraded' | 'unavailable';
  checkedAt: string;
  detail?: string;
}

export interface ScraperEngine {
  readonly definition: EngineDefinition;
  /** Synchronous configuration check (e.g. required settings present). */
  available(): boolean;
  supports(target: ExtractionTarget, context: Pick<EngineContext, 'classification' | 'policy'>): Promise<EngineSupportResult>;
  /** Must honour `context.signal` and `context.budget`, and return (not throw) classified failures. */
  execute(request: ExtractionRequest, context: EngineContext): Promise<EngineExecutionResult>;
  healthCheck(): Promise<EngineHealthResult>;
}

export interface EngineStatus {
  id: string;
  version: string;
  capabilities: EngineCapability[];
  enabled: boolean;
  available: boolean;
}

export class EngineRegistry {
  private readonly engines = new Map<string, ScraperEngine>();
  private readonly disabled: ReadonlySet<string>;

  constructor(options: { disabled?: Iterable<string> } = {}) {
    this.disabled = new Set(options.disabled ?? []);
  }

  register(engine: ScraperEngine): this {
    const definition = engineDefinitionSchema.parse(engine.definition);
    if (this.engines.has(definition.id)) throw new Error(`Engine ${definition.id} is already registered.`);
    this.engines.set(definition.id, engine);
    return this;
  }

  /** Disabled-list entries that name no registered engine (likely configuration typos). */
  unknownDisabled(): string[] {
    return [...this.disabled].filter((id) => !this.engines.has(id));
  }

  get(id: string): ScraperEngine | undefined {
    return this.engines.get(id);
  }

  has(id: string): boolean {
    return this.engines.has(id);
  }

  isEnabled(id: string): boolean {
    return this.engines.has(id) && !this.disabled.has(id);
  }

  /** Registered, enabled and configured. */
  isUsable(id: string): boolean {
    const engine = this.engines.get(id);
    return !!engine && !this.disabled.has(id) && engine.available();
  }

  list(): EngineStatus[] {
    return [...this.engines.values()].map((engine) => ({
      id: engine.definition.id,
      version: engine.definition.version,
      capabilities: [...engine.definition.capabilities],
      enabled: !this.disabled.has(engine.definition.id),
      available: engine.available(),
    }));
  }

  /** Usable engines declaring every listed capability. */
  withCapabilities(capabilities: readonly EngineCapability[]): ScraperEngine[] {
    return [...this.engines.values()].filter((engine) => this.isUsable(engine.definition.id)
      && capabilities.every((capability) => engine.definition.capabilities.includes(capability)));
  }

  /** Capabilities provided by at least one usable engine. */
  availableCapabilities(): Set<EngineCapability> {
    const result = new Set<EngineCapability>();
    for (const engine of this.engines.values()) {
      if (this.isUsable(engine.definition.id)) engine.definition.capabilities.forEach((capability) => result.add(capability));
    }
    return result;
  }

  /**
   * Usable engines that support this target in this mode, in registration order.
   * Each engine's own `supports()` has the final word.
   */
  async eligible(target: ExtractionTarget, mode: ExtractionMode, context: Pick<EngineContext, 'classification' | 'policy'>,
    capabilities: readonly EngineCapability[]): Promise<Array<{ engine: ScraperEngine; support: EngineSupportResult }>> {
    const eligible = [];
    for (const engine of this.withCapabilities(capabilities)) {
      if (!engine.definition.targetKinds.includes(target.kind) || !engine.definition.modes.includes(mode)) continue;
      const support = await engine.supports(target, context);
      if (support.supported) eligible.push({ engine, support });
    }
    return eligible;
  }

  async health(): Promise<Record<string, EngineHealthResult>> {
    const entries = await Promise.all([...this.engines.values()].map(async (engine) => {
      const { id } = engine.definition;
      if (this.disabled.has(id)) return [id, { status: 'unavailable', checkedAt: new Date().toISOString(), detail: 'disabled' }] as const;
      try {
        return [id, await engine.healthCheck()] as const;
      } catch {
        return [id, { status: 'unavailable', checkedAt: new Date().toISOString(), detail: 'health check failed' }] as const;
      }
    }));
    return Object.fromEntries(entries);
  }
}

/**
 * Binds an operation with side effects (a network fetch, a storage write) to one
 * execution. It refuses to start once the execution signal has aborted (deadline,
 * cancellation, or the end of executePlan), passes a signal that aborts the
 * operation in flight, and discards a result that arrives after the abort. This,
 * not the promise race in executePlan, is what stops an engine that ignores its
 * signal: the race only stops waiting for it.
 */
export function executionScoped<A extends unknown[], R>(
  execution: AbortSignal,
  operation: (signal: AbortSignal, ...args: A) => Promise<R>,
): (callerSignal: AbortSignal | undefined, ...args: A) => Promise<R> {
  return async (callerSignal, ...args) => {
    execution.throwIfAborted();
    const signal = callerSignal ? AbortSignal.any([execution, callerSignal]) : execution;
    const result = await operation(signal, ...args);
    execution.throwIfAborted();
    return result;
  };
}
