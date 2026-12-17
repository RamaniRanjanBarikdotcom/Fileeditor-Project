import type { EngineCapability } from './capabilities';
import {
  SCRAPER_CONTRACT_VERSION, discoveredFieldSchema, extractionRecordSchema, extractionWarningSchema, pageArtifactSchema,
  sourceEvidenceSchema, type AccessPolicy, type ArtifactSummary, type DiscoveredField, type ExecutionDiagnostics,
  type ExtractionMode, type ExtractionRecord, type ExtractionResult, type ExtractionTarget, type ExtractionWarning,
  type JobContext, type PageArtifact, type RenderingDiagnostics, type ResourceUsage, type RunOutcome, type SourceEvidence,
  type TargetClassification,
} from './contracts';
import {
  isAcquisitionEngine, isExtractionEngine, type AcquisitionEngine, type AcquisitionOutcome, type EngineContext,
  type EngineRegistry, type ExtractionEngine, type ExtractionOutput, type RenderingSignal,
} from './engine';
import { ScraperError, extractionErrorSchema, type ExtractionError } from './errors';
import { evidenceIntegrityProblems } from './evidence';
import { isTimeout, type ReadyPlan } from './planner';
import { redactUrl } from './redact';

/** Capabilities the acquisition stage provides; extraction engines must cover the rest. */
const ACQUISITION_CAPABILITIES: ReadonlySet<EngineCapability> = new Set(['http-acquisition', 'source-evidence']);

/** Signal codes that mean static HTML is not the whole page (Phase 03 routing input). */
export const DYNAMIC_SIGNALS: ReadonlySet<string> = new Set([
  'APP_SHELL', 'NOSCRIPT_REQUIRED', 'EMPTY_BODY', 'CLIENT_RENDERED_FRAMEWORK', 'LOADING_PLACEHOLDER',
]);

/**
 * A pipeline for one target: the first eligible acquisition engine (or a preferred one)
 * and every usable extraction engine for the mode. Null when no pipeline can provide
 * the required capabilities; the caller then considers complete engines.
 */
export async function planPipeline(registry: EngineRegistry, target: ExtractionTarget, mode: ExtractionMode,
  context: { classification: TargetClassification; policy: AccessPolicy }, required: readonly EngineCapability[],
  excluded: ReadonlySet<string>, preferred: readonly string[]): Promise<{
    acquisition: AcquisitionEngine; extractors: Array<{ id: string; version: string }>; reason: string;
  } | null> {
  const acquisitionNeeds = required.filter((capability) => ACQUISITION_CAPABILITIES.has(capability) && capability !== 'source-evidence');
  const acquisitions = (await registry.eligibleAcquisition(target, mode, context, acquisitionNeeds))
    .filter(({ engine }) => !excluded.has(engine.definition.id));
  if (!acquisitions.length) return null;
  const extractors = registry.extractionEngines(mode).filter((engine) => !excluded.has(engine.definition.id));
  if (!extractors.length) return null;
  const provided = new Set<EngineCapability>();
  for (const engine of [acquisitions[0]!.engine, ...extractors]) engine.definition.capabilities.forEach((capability) => provided.add(capability));
  if (!required.every((capability) => provided.has(capability))) return null;
  const chosen = acquisitions.find(({ engine }) => preferred.includes(engine.definition.id)) ?? acquisitions[0]!;
  return {
    acquisition: chosen.engine,
    extractors: extractors.map((engine) => ({ id: engine.definition.id, version: engine.definition.version })),
    reason: `${chosen.support.reason}; together they provide ${required.join(', ')} for ${context.classification.type} targets in ${mode} mode`,
  };
}

function emptyUsage(): ResourceUsage {
  return { requests: 0, bytes: 0, pages: 0, redirects: 0, durationMs: 0 };
}

/** Everything an artifact says except its content (results never repeat the page). */
export function summarizeArtifact(artifact: PageArtifact): ArtifactSummary {
  const { content: _content, ...summary } = artifact;
  return summary;
}

/**
 * Checks one extractor's output against the artifact it read. Every non-missing value
 * needs evidence that names this artifact and its content hash, so a value can always
 * be traced back to the exact bytes it came from.
 */
export function extractionOutputProblems(output: ExtractionOutput, artifact: PageArtifact, engine: ExtractionEngine): string[] {
  const problems = evidenceIntegrityProblems(output.records, output.evidence);
  for (const item of output.evidence) {
    if (item.engineId !== engine.definition.id) problems.push(`evidence ${item.id} names engine ${item.engineId}`);
    if (item.status !== 'missing' && (item.artifactRef !== artifact.id || item.contentHash !== artifact.contentHash)) {
      problems.push(`evidence ${item.id} does not reference the artifact it was read from`);
    }
  }
  return problems;
}

function guard<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  const stopped = new Promise<never>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  return Promise.race([work, stopped]);
}

/** Records that describe the page itself rather than its content. */
const PAGE_FURNITURE: ReadonlySet<string> = new Set(['metadata', 'open-graph', 'twitter-card', 'embedded-json', 'link', 'image', 'heading', 'form', 'web-page']);

function assess(outcome: RunOutcome, signals: RenderingSignal[], missingRequired: string[], recordCount: number): RenderingDiagnostics {
  const unique = [...new Map(signals.map((signal) => [signal.code, signal])).values()].slice(0, 20)
    .map(({ code, detail }) => ({ code, detail: detail.slice(0, 300) }));
  const dynamic = unique.some((signal) => DYNAMIC_SIGNALS.has(signal.code));
  const base = { signals: unique, missingRequiredFields: missingRequired };
  if (outcome === 'restricted') return { assessment: 'restricted', recommendation: 'none', ...base };
  if (outcome === 'unsupported') return { assessment: 'unsupported', recommendation: 'none', ...base };
  if (outcome === 'failed' || outcome === 'cancelled') return { assessment: 'failed', recommendation: 'none', ...base };
  if (dynamic && (missingRequired.length || recordCount === 0 || outcome === 'partial')) {
    return { assessment: 'dynamic-recommended', recommendation: 'browser-rendering', ...base };
  }
  if (missingRequired.length || outcome === 'partial') {
    return { assessment: dynamic ? 'dynamic-recommended' : 'static-partial', recommendation: dynamic ? 'browser-rendering' : 'none', ...base };
  }
  return { assessment: 'static-complete', recommendation: 'none', ...base };
}

/**
 * Acquires the target once and runs every accepting extraction engine over the same
 * artifact. Deadline, cancellation and capability revocation (SD-025) cover every
 * stage. A restricted or failed acquisition is final: no extractor runs and nothing
 * falls back to another engine.
 */
export async function executePipeline(plan: ReadyPlan, registry: EngineRegistry, job: JobContext, policy: AccessPolicy,
  signal: AbortSignal): Promise<ExtractionResult> {
  const started = Date.now();
  const deadline = started + plan.budget.maxDurationMs;
  const expiry = new AbortController();
  const timer = setTimeout(() => expiry.abort(new DOMException('The execution deadline passed.', 'TimeoutError')), plan.budget.maxDurationMs);
  const engineSignal = AbortSignal.any([signal, expiry.signal]);
  const context: EngineContext = { job, policy, budget: plan.budget, classification: plan.classification, signal: engineSignal, deadline };
  const warnings: ExtractionWarning[] = [...plan.warnings];
  const errors: ExtractionError[] = [];
  const records: ExtractionRecord[] = [];
  const evidence: SourceEvidence[] = [];
  const discovered: DiscoveredField[] = [];
  const signals: RenderingSignal[] = [];
  const engines: NonNullable<ExtractionResult['engines']> = [];
  let usage = emptyUsage();
  let artifact: PageArtifact | undefined;
  let outcome: RunOutcome = 'failed';

  const stopError = (): ExtractionError => {
    const cancelled = signal.aborted && !isTimeout(signal.reason);
    return (cancelled ? new ScraperError('CANCELLED', 'CRAWL_CANCELLED') : new ScraperError('REQUEST_TIMEOUT', 'CRAWL_TIMEOUT')).toJSON(job.correlationId);
  };

  try {
    const candidate = registry.isUsable(plan.engineId) ? registry.get(plan.engineId) : undefined;
    if (!candidate || !isAcquisitionEngine(candidate)) {
      errors.push(new ScraperError('ENGINE_UNAVAILABLE', 'ENGINE_UNAVAILABLE').toJSON(job.correlationId));
    } else {
      engines.push({ id: candidate.definition.id, version: candidate.definition.version, stage: 'acquisition' });
      let acquired: AcquisitionOutcome | undefined;
      try {
        acquired = await guard(candidate.acquire(plan.target, context), engineSignal);
      } catch {
        if (engineSignal.aborted) errors.push(stopError());
        else errors.push(new ScraperError('INTERNAL_ERROR', 'CRAWL_FAILED').toJSON(job.correlationId));
        outcome = signal.aborted && !isTimeout(signal.reason) ? 'cancelled' : 'failed';
      }
      if (acquired) {
        usage = acquired.usage;
        acquired.errors.forEach((error) => errors.push(extractionErrorSchema.parse(error)));
        acquired.warnings.forEach((warning) => warnings.push(extractionWarningSchema.parse(warning)));
        outcome = acquired.outcome;
        if (acquired.artifact && (acquired.outcome === 'success' || acquired.outcome === 'partial')) {
          const parsed = pageArtifactSchema.safeParse(acquired.artifact);
          if (!parsed.success || parsed.data.acquisitionEngineId !== candidate.definition.id) {
            errors.push(new ScraperError('INTERNAL_ERROR', 'CRAWL_FAILED').toJSON(job.correlationId));
            outcome = 'failed';
          } else {
            artifact = parsed.data;
          }
        }
      }
      if (artifact) {
        let extracted = 0;
        let failedExtractors = 0;
        let incompleteExtractors = 0;
        for (const { id } of plan.pipeline?.extractionEngines ?? []) {
          if (engineSignal.aborted) break;
          const extractor = registry.isUsable(id) ? registry.get(id) : undefined;
          if (!extractor || !isExtractionEngine(extractor)) {
            warnings.push({ code: 'EXTRACTOR_UNAVAILABLE', message: `${id} is no longer available.` });
            failedExtractors++;
            continue;
          }
          const acceptance = extractor.accepts(artifact, plan.request);
          if (!acceptance.supported) continue;
          engines.push({ id, version: extractor.definition.version, stage: 'extraction' });
          try {
            const output = await guard(extractor.extract(artifact, plan.request, context), engineSignal);
            const parsedRecords = output.records.map((record) => extractionRecordSchema.parse(record));
            const parsedEvidence = output.evidence.map((item) => sourceEvidenceSchema.parse(item));
            const problems = extractionOutputProblems({ ...output, records: parsedRecords, evidence: parsedEvidence }, artifact, extractor);
            const taken = new Set(records.map((record) => record.id));
            const takenEvidence = new Set(evidence.map((item) => item.id));
            if (parsedRecords.some((record) => taken.has(record.id)) || parsedEvidence.some((item) => takenEvidence.has(item.id))) {
              problems.push('record or evidence ids collide with another extractor');
            }
            if (problems.length) throw new Error(problems[0]);
            records.push(...parsedRecords);
            evidence.push(...parsedEvidence);
            output.warnings.forEach((warning) => warnings.push(extractionWarningSchema.parse(warning)));
            (output.discoveredFields ?? []).forEach((field) => discovered.push(discoveredFieldSchema.parse(field)));
            signals.push(...(output.signals ?? []));
            if (output.incomplete) incompleteExtractors++;
            else extracted++;
          } catch {
            if (engineSignal.aborted) break;
            failedExtractors++;
            warnings.push({ code: 'EXTRACTOR_FAILED', message: `${id} could not read this page; its results are not included.` });
          }
        }
        if (engineSignal.aborted) {
          errors.push(stopError());
          outcome = signal.aborted && !isTimeout(signal.reason) ? 'cancelled' : 'failed';
        } else if (!extracted && incompleteExtractors && !records.length) {
          // Every extractor stopped at a limit: nothing was read, and the run says so.
          errors.push(new ScraperError('RESOURCE_LIMIT_EXCEEDED', 'CONTENT_TOO_LARGE').toJSON(job.correlationId));
          outcome = 'failed';
        } else if (!extracted && !incompleteExtractors) {
          errors.push(new ScraperError('EXTRACTION_FAILED', failedExtractors ? 'EXTRACTOR_FAILED' : 'UNSUPPORTED_CONTENT').toJSON(job.correlationId));
          outcome = failedExtractors ? 'failed' : 'unsupported';
        } else if (failedExtractors || incompleteExtractors || outcome === 'partial') {
          outcome = 'partial';
        }
      }
    }
  } finally {
    clearTimeout(timer);
    // Revoke whatever the engines still hold, as executePlan does.
    expiry.abort(new DOMException('The execution has finished.', 'AbortError'));
  }

  // A result after cancellation or the deadline publishes nothing.
  const stopped = outcome === 'cancelled' || errors.some((error) => error.code === 'CANCELLED' || error.code === 'REQUEST_TIMEOUT');
  const kept = stopped ? { records: [], evidence: [], discovered: [] } : { records, evidence, discovered };
  const requiredKeys = (plan.request.schema?.fields ?? []).filter((field) => field.required).map((field) => field.key);
  const custom = kept.records.filter((record) => record.group === 'custom');
  // Each engine fills only the fields it reads (CSS here, JSON paths there), so a required
  // key is judged on the records that carry it: missing when none does, or any lacks a value.
  const missingRequired = requiredKeys.filter((key) => {
    const carrying = custom.filter((record) => record.fields[key]);
    return !carrying.length || carrying.some((record) => record.fields[key]!.status === 'missing');
  });
  if (outcome === 'success' && missingRequired.length) outcome = 'partial';
  if (missingRequired.length && !stopped) {
    warnings.push({ code: 'REQUIRED_FIELD_MISSING', message: `Not found on the page: ${missingRequired.join(', ').slice(0, 250)}.` });
  }
  const content = kept.records.filter((record) => !PAGE_FURNITURE.has(record.group ?? '')).length;
  const rendering = assess(outcome, signals, missingRequired, content);
  const [firstError] = errors;
  const diagnostics: ExecutionDiagnostics = {
    correlationId: job.correlationId, jobId: job.jobId,
    ...('url' in plan.target && { target: redactUrl(plan.target.url) }),
    classification: plan.classification.type, policyDecision: plan.classification.policy,
    engineId: plan.engineId, selectionReason: plan.selectionReason.slice(0, 300), outcome,
    ...(firstError && { errorCode: firstError.legacyCode ?? firstError.code, retryable: firstError.retryable }),
    durationMs: Date.now() - started, usage: { ...usage, durationMs: Date.now() - started },
  };
  return {
    contractVersion: SCRAPER_CONTRACT_VERSION, jobId: job.jobId, outcome, records: kept.records, evidence: kept.evidence,
    warnings: [...new Map(warnings.map((warning) => [`${warning.code}\u0000${warning.message}`, warning])).values()].slice(0, 100),
    errors, diagnostics, rendering, engines,
    discoveredFields: kept.discovered.slice(0, 200),
    artifacts: artifact && !stopped ? [summarizeArtifact(artifact)] : [],
  };
}
