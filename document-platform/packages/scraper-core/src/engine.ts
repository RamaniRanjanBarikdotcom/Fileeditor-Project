import type { EngineCapability } from './capabilities';
import {
  engineDefinitionSchema, type AccessPolicy, type DiscoveredField, type EngineDefinition, type EngineExecutionResult,
  type EngineStage, type ExtractionMode, type ExtractionRecord, type ExtractionRequest, type ExtractionTarget,
  type ExtractionWarning, type JobContext, type PageArtifact, type ResourceBudget, type ResourceUsage, type RunOutcome,
  type SourceEvidence, type TargetClassification,
} from './contracts';
import type { ExtractionError } from './errors';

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
  /** The validated request (pipelines): an acquisition engine reads its own options from it. */
  readonly request?: ExtractionRequest;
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

/** What an acquisition engine returns: one artifact, or a classified failure. */
export interface AcquisitionOutcome {
  outcome: RunOutcome;
  artifact?: PageArtifact;
  errors: ExtractionError[];
  warnings: ExtractionWarning[];
  usage: ResourceUsage;
}

/** Fetches a target once and produces the artifact every extraction engine reads. */
export interface AcquisitionEngine {
  readonly definition: EngineDefinition;
  available(): boolean;
  supports(target: ExtractionTarget, context: Pick<EngineContext, 'classification' | 'policy'>): Promise<EngineSupportResult>;
  /** Must honour the signal and budget across redirects and retries, and return (not throw) classified failures. */
  acquire(target: ExtractionTarget, context: EngineContext): Promise<AcquisitionOutcome>;
  healthCheck(): Promise<EngineHealthResult>;
}

/** A dynamic-rendering hint an extractor observed (Phase 03 routing input). */
export interface RenderingSignal {
  code: string;
  detail: string;
}

export interface ExtractionOutput {
  records: ExtractionRecord[];
  evidence: SourceEvidence[];
  warnings: ExtractionWarning[];
  discoveredFields?: DiscoveredField[];
  signals?: RenderingSignal[];
  /** True when a limit stopped the engine before it read the whole page. */
  incomplete?: boolean;
}

/** Reads an acquired artifact; never fetches. Several run on the same artifact. */
export interface ExtractionEngine {
  readonly definition: EngineDefinition;
  available(): boolean;
  accepts(artifact: PageArtifact, request: ExtractionRequest): EngineSupportResult;
  extract(artifact: PageArtifact, request: ExtractionRequest, context: EngineContext): Promise<ExtractionOutput>;
  healthCheck(): Promise<EngineHealthResult>;
}

export type AnyEngine = ScraperEngine | AcquisitionEngine | ExtractionEngine;

export function stageOf(engine: Pick<AnyEngine, 'definition'>): EngineStage {
  return engine.definition.stage ?? 'complete';
}

export function isCompleteEngine(engine: AnyEngine): engine is ScraperEngine {
  return stageOf(engine) === 'complete';
}

export function isAcquisitionEngine(engine: AnyEngine): engine is AcquisitionEngine {
  return stageOf(engine) === 'acquisition';
}

export function isExtractionEngine(engine: AnyEngine): engine is ExtractionEngine {
  return stageOf(engine) === 'extraction';
}

const STAGE_METHODS: Record<EngineStage, string[]> = {
  complete: ['supports', 'execute'],
  acquisition: ['supports', 'acquire'],
  extraction: ['accepts', 'extract'],
};

export interface EngineStatus {
  id: string;
  version: string;
  stage: EngineStage;
  capabilities: EngineCapability[];
  enabled: boolean;
  available: boolean;
}

export class EngineRegistry {
  private readonly engines = new Map<string, AnyEngine>();
  private readonly disabled: ReadonlySet<string>;

  constructor(options: { disabled?: Iterable<string> } = {}) {
    this.disabled = new Set(options.disabled ?? []);
  }

  register(engine: AnyEngine): this {
    const definition = engineDefinitionSchema.parse(engine.definition);
    if (this.engines.has(definition.id)) throw new Error(`Engine ${definition.id} is already registered.`);
    const stage = definition.stage ?? 'complete';
    const missing = STAGE_METHODS[stage].filter((method) => typeof (engine as unknown as Record<string, unknown>)[method] !== 'function');
    if (missing.length) throw new Error(`Engine ${definition.id} declares stage ${stage} but lacks ${missing.join(', ')}.`);
    if (stage === 'extraction' && !definition.contentKinds?.length) throw new Error(`Extraction engine ${definition.id} must declare contentKinds.`);
    this.engines.set(definition.id, engine);
    return this;
  }

  /** Disabled-list entries that name no registered engine (likely configuration typos). */
  unknownDisabled(): string[] {
    return [...this.disabled].filter((id) => !this.engines.has(id));
  }

  get(id: string): AnyEngine | undefined {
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
      stage: stageOf(engine),
      capabilities: [...engine.definition.capabilities],
      enabled: !this.disabled.has(engine.definition.id),
      available: engine.available(),
    }));
  }

  /** Usable engines declaring every listed capability (of one stage, when given). */
  withCapabilities(capabilities: readonly EngineCapability[], stage?: EngineStage): AnyEngine[] {
    return [...this.engines.values()].filter((engine) => this.isUsable(engine.definition.id)
      && (!stage || stageOf(engine) === stage)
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
    for (const engine of this.withCapabilities(capabilities, 'complete')) {
      if (!isCompleteEngine(engine)) continue;
      if (!engine.definition.targetKinds.includes(target.kind) || !engine.definition.modes.includes(mode)) continue;
      const support = await engine.supports(target, context);
      if (support.supported) eligible.push({ engine, support });
    }
    return eligible;
  }

  /** Usable acquisition engines that support this target in this mode, in registration order. */
  async eligibleAcquisition(target: ExtractionTarget, mode: ExtractionMode, context: Pick<EngineContext, 'classification' | 'policy'>,
    capabilities: readonly EngineCapability[]): Promise<Array<{ engine: AcquisitionEngine; support: EngineSupportResult }>> {
    const eligible = [];
    for (const engine of this.withCapabilities(capabilities, 'acquisition')) {
      if (!isAcquisitionEngine(engine)) continue;
      if (!engine.definition.targetKinds.includes(target.kind) || !engine.definition.modes.includes(mode)) continue;
      const support = await engine.supports(target, context);
      if (support.supported) eligible.push({ engine, support });
    }
    return eligible;
  }

  /** Usable extraction engines for this mode, in registration order (artifact checks happen after acquisition). */
  extractionEngines(mode: ExtractionMode): ExtractionEngine[] {
    return this.withCapabilities([], 'extraction')
      .filter((engine): engine is ExtractionEngine => isExtractionEngine(engine) && engine.definition.modes.includes(mode));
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
