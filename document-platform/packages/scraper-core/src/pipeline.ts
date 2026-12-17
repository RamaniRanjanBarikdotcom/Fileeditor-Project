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
const ACQUISITION_CAPABILITIES: ReadonlySet<EngineCapability> = new Set(['http-acquisition', 'source-evidence', 'dynamic-rendering',
  'headless-browser', 'javascript-execution', 'screenshot-capture', 'network-response-observation', 'infinite-scroll']);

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

/** One acquisition and its extractions: everything a result is built from. */
interface Attempt {
  engineId: string;
  outcome: RunOutcome;
  /** Stopped by cancellation or the deadline: nothing it found may be published. */
  stopped: boolean;
  records: ExtractionRecord[];
  evidence: SourceEvidence[];
  discovered: DiscoveredField[];
  warnings: ExtractionWarning[];
  errors: ExtractionError[];
  engines: NonNullable<ExtractionResult['engines']>;
  usage: ResourceUsage;
  artifact?: PageArtifact;
  missingRequired: string[];
  /** Records about the page's content (not its metadata). */
  content: number;
  rendering: RenderingDiagnostics;
}

/**
 * Acquires the target once with `engineId` and runs every accepting extraction engine over
 * the same artifact. A restricted or failed acquisition is final for this attempt: no
 * extractor runs. `context.signal` covers the attempt; `cancelled` is the caller's signal.
 */
async function runAttempt(engineId: string, plan: ReadyPlan, registry: EngineRegistry, context: EngineContext,
  cancelled: AbortSignal): Promise<Attempt> {
  const { job } = context;
  const engineSignal = context.signal;
  const warnings: ExtractionWarning[] = [];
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
    const byCaller = cancelled.aborted && !isTimeout(cancelled.reason);
    return (byCaller ? new ScraperError('CANCELLED', 'CRAWL_CANCELLED') : new ScraperError('REQUEST_TIMEOUT', 'CRAWL_TIMEOUT')).toJSON(job.correlationId);
  };
  const stoppedOutcome = (): RunOutcome => cancelled.aborted && !isTimeout(cancelled.reason) ? 'cancelled' : 'failed';

  const candidate = registry.isUsable(engineId) ? registry.get(engineId) : undefined;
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
      outcome = engineSignal.aborted ? stoppedOutcome() : 'failed';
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
        outcome = stoppedOutcome();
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
  const content = kept.records.filter((record) => !PAGE_FURNITURE.has(record.group ?? '')).length;
  return {
    engineId, outcome, stopped, ...kept, warnings, errors, engines, usage, ...(artifact && !stopped && { artifact }),
    missingRequired, content, rendering: assess(outcome, signals, missingRequired, content),
  };
}

/** Time a browser attempt needs at least; escalation is skipped when less is left (SD-039). */
export const MIN_ESCALATION_MS = 15_000;
/** Kept back from the job deadline for storing the result after an escalation. */
const ESCALATION_RESERVE_MS = 5_000;

/** The rendered attempt is used only when it is better: fewer missing required fields, then more content. */
function improves(rendered: Attempt, static_: Attempt): boolean {
  if (rendered.stopped || (rendered.outcome !== 'success' && rendered.outcome !== 'partial')) return false;
  if (rendered.missingRequired.length !== static_.missingRequired.length) return rendered.missingRequired.length < static_.missingRequired.length;
  return rendered.content > static_.content;
}

function addUsage(a: ResourceUsage, b: ResourceUsage): ResourceUsage {
  return { requests: a.requests + b.requests, bytes: a.bytes + b.bytes, pages: a.pages + b.pages, redirects: a.redirects + b.redirects,
    durationMs: a.durationMs + b.durationMs };
}

/**
 * Runs a pipeline plan. Automatic mode (SD-039) acquires without a browser first and
 * escalates once to the planned browser engine only when that result succeeded or was
 * partial and its assessment recommends rendering; a restricted, unsupported, failed or
 * stopped first attempt never escalates, and static or browser mode never switches
 * engine. Deadline, cancellation and capability revocation (SD-025) cover every stage.
 */
export async function executePipeline(plan: ReadyPlan, registry: EngineRegistry, job: JobContext, policy: AccessPolicy,
  signal: AbortSignal): Promise<ExtractionResult> {
  const started = Date.now();
  const deadline = started + plan.budget.maxDurationMs;
  const expiry = new AbortController();
  const timer = setTimeout(() => expiry.abort(new DOMException('The execution deadline passed.', 'TimeoutError')), plan.budget.maxDurationMs);
  const engineSignal = AbortSignal.any([signal, expiry.signal]);
  const base = { job, policy, budget: plan.budget, classification: plan.classification, request: plan.request };
  const attempts: Attempt[] = [];
  let used: Attempt;
  let reason: string;
  const routingMode = plan.routing?.mode ?? 'static';
  try {
    used = await runAttempt(plan.engineId, plan, registry, { ...base, signal: engineSignal, deadline }, signal);
    attempts.push(used);
    reason = routingMode === 'auto' && !plan.routing?.escalation ? 'Automatic mode without a browser engine: static acquisition only.'
      : routingMode === 'auto' ? 'Automatic mode: static acquisition first.'
        : routingMode === 'browser' ? 'Headless browser mode.' : 'Static HTTP mode.';
    const escalation = plan.routing?.escalation;
    if (escalation && routingMode === 'auto') {
      const eligible = !used.stopped && (used.outcome === 'success' || used.outcome === 'partial')
        && used.rendering.recommendation === 'browser-rendering';
      const left = deadline - Date.now() - ESCALATION_RESERVE_MS;
      if (!eligible) {
        reason = used.outcome === 'restricted' ? 'Automatic mode: the site restricts access; no browser was started.'
          : used.outcome === 'success' || used.outcome === 'partial' ? 'Automatic mode: the static page was enough; no browser was started.'
            : 'Automatic mode: the static attempt stopped; no browser was started.';
      } else if (left < MIN_ESCALATION_MS || engineSignal.aborted) {
        reason = 'Automatic mode: the page needs a browser, but too little time was left to render it.';
        used.warnings.push({ code: 'BROWSER_ESCALATION_SKIPPED', message: 'The page looks JavaScript-rendered, but too little time was left to render it.' });
      } else {
        // The rendered attempt gets its own deadline inside the job's, so a slow render
        // cannot cost the static result; the caller's cancellation still stops everything.
        const sub = new AbortController();
        const subTimer = setTimeout(() => sub.abort(new DOMException('The rendering deadline passed.', 'TimeoutError')), left);
        try {
          const rendered = await runAttempt(escalation.engineId, plan, registry,
            { ...base, signal: AbortSignal.any([engineSignal, sub.signal]), deadline: Date.now() + left }, signal);
          attempts.push(rendered);
          if (signal.aborted && !isTimeout(signal.reason)) {
            used = rendered;
          } else if (improves(rendered, used)) {
            used = rendered;
            reason = 'Automatic mode: the static page needed a browser; the rendered page was used.';
          } else {
            reason = 'Automatic mode: the page was rendered, but it added nothing; the static result was kept.';
            const [failure] = rendered.errors;
            used.warnings.push(failure
              ? { code: 'BROWSER_ESCALATION_FAILED', message: `Rendering stopped (${failure.code}); the static result is shown.` }
              : { code: 'BROWSER_ESCALATION_NO_GAIN', message: 'The rendered page found nothing more; the static result is shown.' });
          }
        } finally {
          clearTimeout(subTimer);
          sub.abort(new DOMException('The rendering attempt has finished.', 'AbortError'));
        }
      }
    }
  } finally {
    clearTimeout(timer);
    // Revoke whatever the engines still hold, as executePlan does.
    expiry.abort(new DOMException('The execution has finished.', 'AbortError'));
  }

  const warnings: ExtractionWarning[] = [...plan.warnings, ...used.warnings];
  if (used.missingRequired.length && !used.stopped) {
    warnings.push({ code: 'REQUIRED_FIELD_MISSING', message: `Not found on the page: ${used.missingRequired.join(', ').slice(0, 250)}.` });
  }
  const usage = attempts.map((attempt) => attempt.usage).reduce(addUsage);
  const [firstError] = used.errors;
  const diagnostics: ExecutionDiagnostics = {
    correlationId: job.correlationId, jobId: job.jobId,
    ...('url' in plan.target && { target: redactUrl(plan.target.url) }),
    classification: plan.classification.type, policyDecision: plan.classification.policy,
    engineId: used.engineId, selectionReason: plan.selectionReason.slice(0, 300), outcome: used.outcome,
    ...(firstError && { errorCode: firstError.legacyCode ?? firstError.code, retryable: firstError.retryable }),
    durationMs: Date.now() - started, usage: { ...usage, durationMs: Date.now() - started },
  };
  // Every artifact read is listed (the used one first), so static and rendered evidence stay traceable.
  const artifacts = used.stopped ? [] : [used, ...attempts.filter((attempt) => attempt !== used)]
    .flatMap((attempt) => attempt.artifact ? [summarizeArtifact(attempt.artifact)] : []);
  return {
    contractVersion: SCRAPER_CONTRACT_VERSION, jobId: job.jobId, outcome: used.outcome, records: used.records, evidence: used.evidence,
    warnings: [...new Map(warnings.map((warning) => [`${warning.code}\u0000${warning.message}`, warning])).values()].slice(0, 100),
    errors: used.errors, diagnostics, rendering: used.rendering,
    engines: attempts.flatMap((attempt) => attempt.engines),
    discoveredFields: used.discovered.slice(0, 200),
    artifacts,
    ...(plan.routing && { routing: {
      mode: plan.routing.mode, escalated: attempts.length > 1, reason,
      attempts: attempts.map((attempt) => ({
        engineId: attempt.engineId, outcome: attempt.outcome, assessment: attempt.rendering.assessment,
        ...(attempt.artifact && { artifactId: attempt.artifact.id }), records: attempt.records.length,
        missingRequiredFields: attempt.missingRequired.slice(0, 100), used: attempt === used,
      })),
    } }),
  };
}
